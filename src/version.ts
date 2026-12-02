import packageJson from "../package.json";

declare const __CAPACITIES_CLI_VERSION__: string | undefined;

export const CLI_VERSION: string =
  typeof __CAPACITIES_CLI_VERSION__ === "string" ? __CAPACITIES_CLI_VERSION__ : packageJson.version;
export const SDK_VERSION: string = packageJson.dependencies["@capacities/api"];
