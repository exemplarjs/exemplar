import { fc, test } from '@fast-check/vitest';
import { FAITHFUL_WRAPPERS, PARSER_LOCATOR_WRAPPERS } from '@test/helpers/filters';
import { modularDocuments } from '@test/helpers/modular-documents';
import { buildFromSAX, elementBases, OwnLocatorFilter, ROUTES, textOf } from '@test/helpers/trees';
import { factory, MAIN } from '@test/helpers/xinclude';
import { expect } from 'vitest';
import { type Document, DocumentBuilder } from '@exemplarjs/dom';
import { type SAXHandler, XMLFilterImpl } from '@exemplarjs/sax';
import { createOwnLocatorFilter, readerAt } from '@exemplarjs/test-support';
import { XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { StreamReaderDelegate } from '@exemplarjs/xml/filters';

// The release run scales the number of runs up.
const SCALE = Number(globalThis.process?.env['EXEMPLAR_FUZZ_SCALE'] ?? 1);
const RUNS = { numRuns: 100 * SCALE };

test.prop([modularDocuments, fc.boolean(), fc.boolean()], RUNS)(
  'gives the same text and base URIs by every route, for entities, inclusions and fallbacks in one another',
  async ({ main, files, fixupBaseURIs, text, bases }, coalescing, reportEntityBoundaries) => {
    const options = { coalescing, reportEntityBoundaries };
    for (const [route, buildFrom] of ROUTES) {
      const async = route.endsWith('asynchronously');
      const inputFactory = factory(files, { async, settings: { fixupBaseURIs }, options });
      // eslint-disable-next-line no-await-in-loop -- one route at a time, so that a failure names the first
      const tree = await buildFrom(inputFactory, { text: main, systemId: MAIN });
      expect([textOf(tree), elementBases(tree)], route).toEqual([text, bases]);
    }
  }
);

test.prop([modularDocuments, fc.boolean()], RUNS)(
  'gives the same text and base URIs through handlers that hold events back, give their own locator or copy attributes',
  ({ main, files, fixupBaseURIs, text, bases }, coalescing) => {
    const inputFactory = factory(files, { settings: { fixupBaseURIs }, options: { coalescing } });
    for (const [name, wrap] of FAITHFUL_WRAPPERS) {
      for (const builder of [new DocumentBuilder(), new XdmDocumentBuilder()]) {
        const source = { text: main, systemId: MAIN };
        const tree = buildFromSAX<Document | XdmNode>(inputFactory, builder.createSAXHandler(), source, wrap);
        expect([textOf(tree), elementBases(tree)], name).toEqual([text, bases]);
      }
    }
  }
);

test.prop([modularDocuments, fc.boolean()], RUNS)(
  'gives each element the base URI it has in the whole result when a tree is built from a reader that stands at it',
  ({ main, files, fixupBaseURIs, bases }, coalescing) => {
    const inputFactory = factory(files, { settings: { fixupBaseURIs }, options: { coalescing } });
    const source = { text: main, systemId: MAIN };
    for (const [index, base] of bases.entries()) {
      const trees = [
        new DocumentBuilder().parse(readerAt(inputFactory, source, index)),
        new XdmDocumentBuilder().parse(readerAt(inputFactory, source, index)),
        buildFromSAX(inputFactory, new DocumentBuilder().createSAXHandler(), readerAt(inputFactory, source, index)),
        buildFromSAX(inputFactory, new XdmDocumentBuilder().createSAXHandler(), readerAt(inputFactory, source, index)),
        ...[...PARSER_LOCATOR_WRAPPERS.map(([, wrap]) => wrap), (next: SAXHandler) => new OwnLocatorFilter(next)].map(
          (wrap) =>
            buildFromSAX(
              inputFactory,
              new XdmDocumentBuilder().createSAXHandler(),
              readerAt(inputFactory, source, index),
              wrap
            )
        ),
      ];
      expect(trees.map((tree) => elementBases(tree)[0])).toEqual(trees.map(() => base));
    }
  }
);

test.prop([modularDocuments, fc.boolean()], RUNS)(
  'gives the same base URIs whether a delegate or a SAX filter gives every file another URI',
  ({ main, files, fixupBaseURIs }, coalescing) => {
    const publish = (uri: string | undefined): string => String(uri).replace('file:///', 'https://h/');
    class RelocatingDelegate extends StreamReaderDelegate {
      override location(): Location {
        const location = super.location();
        return { ...location, systemId: publish(location.systemId) };
      }
    }
    const RelocatingFilter = createOwnLocatorFilter(XMLFilterImpl, publish);
    const inputFactory = factory(files, { settings: { fixupBaseURIs }, options: { coalescing } });
    const source = { text: main, systemId: MAIN };
    const delegate = () => new RelocatingDelegate(inputFactory.createStreamReader(source));
    for (const builder of [new DocumentBuilder(), new XdmDocumentBuilder()]) {
      const treeOf = (from: typeof source | RelocatingDelegate, wrap?: (next: SAXHandler) => SAXHandler) =>
        buildFromSAX<Document | XdmNode>(inputFactory, builder.createSAXHandler(), from, wrap);
      const expected = elementBases(builder.parse(delegate()));
      const fromDelegate = treeOf(delegate());
      const throughFilter = treeOf(source, (next) => new RelocatingFilter(next));
      expect([elementBases(fromDelegate), elementBases(throughFilter)]).toEqual([expected, expected]);
    }
  }
);
