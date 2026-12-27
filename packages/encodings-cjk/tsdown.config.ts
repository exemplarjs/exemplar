import { createLibraryConfig } from '@exemplarjs/build-config';

// The tables are constants too, and would be copied into the module that reads them.
export default createLibraryConfig({ inputOptions: { optimization: { inlineConst: false } } });
