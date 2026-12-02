import type { ReadFile } from "../core/input";
import type { Environment, InputStream, OutputStream } from "../core/io";

export interface TokenStore {
  get(): Promise<string | undefined>;
  set(token: string): Promise<void>;
  /** Returns true when a stored token was removed, false when nothing was stored. */
  delete(): Promise<boolean>;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface Runtime {
  readonly env: Environment;
  readonly stdout: OutputStream;
  readonly stderr: OutputStream;
  readonly stdin: InputStream;
  readonly fetch: FetchLike;
  readonly tokenStore: TokenStore;
  readonly readFile: ReadFile;
}
