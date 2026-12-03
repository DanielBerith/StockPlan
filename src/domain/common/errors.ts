export abstract class DomainError extends Error {
  readonly code: string;

  protected constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = new.target.name;
  }
}

export interface RuleErrorOptions {
  title?: string;
  extensions?: Record<string, unknown>;
}

export class BusinessRuleError extends DomainError {
  readonly title: string | undefined;
  readonly extensions: Record<string, unknown>;

  constructor(code: string, message: string, options: RuleErrorOptions = {}) {
    super(code, message);
    this.title = options.title;
    this.extensions = options.extensions ?? {};
  }
}

export class InvalidStatusTransitionError extends DomainError {
  readonly entityName: string;
  readonly from: string;
  readonly to: string;

  constructor(entityName: string, from: string, to: string) {
    super("invalid_status_transition", `${entityName} cannot move from ${from} to ${to}.`);
    this.entityName = entityName;
    this.from = from;
    this.to = to;
  }
}

export class NotFoundError extends Error {
  readonly entityName: string;
  readonly key: string | number;

  constructor(entityName: string, key: string | number) {
    super(`${entityName} ${key} was not found.`);
    this.name = "NotFoundError";
    this.entityName = entityName;
    this.key = key;
  }
}
