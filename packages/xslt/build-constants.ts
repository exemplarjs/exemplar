import packageJson from './package.json' with { type: 'json' };

/** The names the build and the tests replace in the sources, with their values from `package.json`. */
export const BUILD_CONSTANTS = {
  __EXEMPLAR_VERSION__: JSON.stringify(packageJson.version),
  __EXEMPLAR_HOMEPAGE__: JSON.stringify(packageJson.homepage),
};
