import { createLibraryConfig } from '@exemplarjs/build-config';
import { BUILD_CONSTANTS } from './build-constants.ts';

export default createLibraryConfig({ define: BUILD_CONSTANTS });
