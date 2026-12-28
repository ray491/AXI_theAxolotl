export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly missing?: string[];

  constructor(status: number, code: string, missing?: string[]) {
    super(code);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.missing = missing;
  }
}
