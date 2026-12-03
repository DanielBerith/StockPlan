import { switchActive } from "../common/active.js";
import { AggregateRoot } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";

export interface SupplierDetails {
  name: string;
  email: string | null;
}

export interface SupplierState extends SupplierDetails {
  id: number;
  version: number;
  code: string;
  isActive: boolean;
  createdAt: Date;
}

export class Supplier extends AggregateRoot {
  static readonly CodeMaxLength = 20;
  static readonly NameMaxLength = 100;
  static readonly EmailMaxLength = 200;

  readonly state: Readonly<SupplierState>;
  readonly #state: SupplierState;

  private constructor(state: SupplierState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static create(code: string, details: SupplierDetails, now: Date): Supplier {
    const checked = Guard.code(code, "Code", Supplier.CodeMaxLength);
    const supplier = new Supplier({ id: 0, version: 0, code: checked, name: "", email: null, isActive: true, createdAt: now });
    supplier.update(details);
    return supplier;
  }

  static restore(state: SupplierState): Supplier {
    return new Supplier(state);
  }

  get code(): string {
    return this.#state.code;
  }

  update(details: SupplierDetails): void {
    this.#state.name = Guard.text(details.name, "Name", Supplier.NameMaxLength);
    this.#state.email = Guard.optionalText(details.email, "Email", Supplier.EmailMaxLength);
  }

  setActive(isActive: boolean): void {
    this.#state.isActive = switchActive(this.#state.isActive, isActive, "Supplier", this.code);
  }

  ensureActive(): void {
    if (!this.#state.isActive) {
      throw new BusinessRuleError("supplier_inactive", `Supplier ${this.code} is inactive and takes no new orders.`);
    }
  }
}
