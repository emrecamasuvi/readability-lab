/** A failure of the run itself (browser, navigation), as opposed to a usage error. The CLI exits with 3. */
export class OperationalError extends Error {
  readonly exitCode = 3;
}

/** Bad arguments or input files. The CLI exits with 2. */
export class UsageError extends Error {
  readonly exitCode = 2;
}
