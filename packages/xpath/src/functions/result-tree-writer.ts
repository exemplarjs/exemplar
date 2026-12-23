import { AttributeFlag, NameTable, TreeBuilder, XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { ROOT_NODE, SingletonSequence } from '@exemplarjs/xdm/internal';
import { FN_NAMESPACE } from '@/static/static-context';

/** The names of the trees functions make, a fixed vocabulary shared by every tree. */
const RESULT_NAMES = new NameTable();

/** Writes the tree a function gives, such as `json-to-xml`'s, all its elements in the `fn` namespace. */
export class ResultTreeWriter {
  // Results are mostly small: the tree starts at its least and grows as needed.
  protected readonly builder = new TreeBuilder({ names: RESULT_NAMES, expectedNodes: 0 });

  /** Starts an element of the `fn` namespace. */
  protected startElement(localName: string): void {
    this.builder.startElement(RESULT_NAMES.code(localName, FN_NAMESPACE));
  }

  /** Starts the root element, which declares the `fn` namespace as the default one. */
  protected startRootElement(localName: string): void {
    this.startElement(localName);
    this.builder.namespace('', FN_NAMESPACE);
  }

  /** Adds an attribute in no namespace. */
  protected attribute(name: string, value: string): void {
    this.builder.attribute(RESULT_NAMES.code(name, ''), value, AttributeFlag.NONE);
  }

  /** The root of the tree written. */
  protected finish(): XdmValue {
    return new SingletonSequence(XdmNode.of(this.builder.finish(), ROOT_NODE));
  }
}
