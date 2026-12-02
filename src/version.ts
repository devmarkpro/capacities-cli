import packageJson from "../package.json";

export const CLI_VERSION: string = packageJson.version;
export const SDK_VERSION: string = packageJson.dependencies["@capacities/api"];
