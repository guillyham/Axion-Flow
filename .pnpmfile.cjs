// Vite's optional Lightning CSS engine is not used: this app selects PostCSS and esbuild explicitly.
module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name === 'vite' && pkg.peerDependencies) {
        delete pkg.peerDependencies.lightningcss;
        if (pkg.peerDependenciesMeta) delete pkg.peerDependenciesMeta.lightningcss;
      }
      return pkg;
    },
  },
};
