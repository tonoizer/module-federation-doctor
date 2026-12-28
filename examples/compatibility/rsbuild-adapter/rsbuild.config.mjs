import { pluginModuleFederation } from "@module-federation/rsbuild-plugin";
import { pluginModuleFederationDoctor } from "@tonoizer/mfdoctor/rsbuild";

const firstOptions = {
  name: "rsbuild_adapter",
  manifest: true,
  filename: "firstRemoteEntry.js",
  exposes: { "./First": "./src/First.js" },
  shared: {},
};

export default {
  output: { assetPrefix: "/dist/" },
  plugins: [
    pluginModuleFederation(firstOptions),
    // No `moduleFederation` here: this cell proves that the adapter reads it.
    pluginModuleFederationDoctor({
      rules: {
        "artifact/types-missing": "off",
        "artifact/dts-disabled": "off",
      },
    }),
  ],
};
