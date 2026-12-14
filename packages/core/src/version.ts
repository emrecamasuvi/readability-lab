declare const __RL_VERSION__: string | undefined;

/** Package or app version, injected at build time via `__RL_VERSION__`. */
export const VERSION: string = typeof __RL_VERSION__ === "string" ? __RL_VERSION__ : "0.0.0-dev";
export const PRODUCT = "Readability Lab";
/** The exact wording used wherever an effect is unestablished. */
export const NRQI = "No reliable quantitative improvement established.";
