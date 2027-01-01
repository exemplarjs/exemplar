/** What a SAX locator gives, whichever package's type it has. */
interface LocatorLike {
  readonly lineNumber: number;
  readonly columnNumber: number;
  readonly systemId: string | undefined;
  readonly publicId: string | undefined;
  readonly xmlVersion: string;
  readonly encoding: string | undefined;
}

/** What a filter's locator gives for the URI the parser's gives. */
type ChangeURI = (uri: string | undefined) => string | undefined;

/** A class of SAX filters, such as `XMLFilterImpl`, which a mixin can extend. */
// eslint-disable-next-line typescript/no-explicit-any -- a mixin's base constructor must take `any[]`
type FilterClass = new (...args: any[]) => { setDocumentLocator(locator: LocatorLike): void };

/** Creates a locator that delegates to another, and gives its URI as `toURI` changes it. */
export function createLocatorDelegate(locator: LocatorLike, toURI: ChangeURI = (uri) => uri): LocatorLike {
  return {
    get lineNumber() {
      return locator.lineNumber;
    },
    get columnNumber() {
      return locator.columnNumber;
    },
    get systemId() {
      return toURI(locator.systemId);
    },
    get publicId() {
      return locator.publicId;
    },
    get xmlVersion() {
      return locator.xmlVersion;
    },
    get encoding() {
      return locator.encoding;
    },
  };
}

/** A filter class that passes on a locator of its own, made from the filter class it extends. */
export function createOwnLocatorFilter<Filter extends FilterClass>(Base: Filter, toURI?: ChangeURI) {
  class OwnLocatorFilter extends Base {
    override setDocumentLocator(locator: LocatorLike): void {
      super.setDocumentLocator(createLocatorDelegate(locator, toURI));
    }
  }
  return OwnLocatorFilter as Filter;
}
