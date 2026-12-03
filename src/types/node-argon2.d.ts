declare module "node:crypto" {
  export interface Argon2Options {
    message: string | Buffer;
    nonce: Buffer;
    parallelism: number;
    tagLength: number;
    memory: number;
    passes: number;
  }

  export function argon2Sync(algorithm: "argon2d" | "argon2i" | "argon2id", options: Argon2Options): Buffer;
}
