export type FieldErrors = Record<string, string[]>;

export class RequestValidationError extends Error {
  readonly errors: FieldErrors;

  constructor(errors: FieldErrors) {
    super("One or more validation errors occurred.");
    this.name = "RequestValidationError";
    this.errors = errors;
  }

  static single(field: string, message: string): RequestValidationError {
    return new RequestValidationError({ [field]: [message] });
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}
