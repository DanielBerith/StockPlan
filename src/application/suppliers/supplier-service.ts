import { z } from "zod";
import { deliveryPerformance, type DeliveryPerformance } from "../../domain/orders/delivery-performance.js";
import { Supplier, type SupplierState } from "../../domain/suppliers/supplier.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { periodOf, periodQuery, type Period } from "../common/period.js";
import { code, email, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork } from "../repositories.js";

const details = {
  name: text(Supplier.NameMaxLength),
  email: email(Supplier.EmailMaxLength)
    .nullish()
    .transform((value) => value ?? null),
};

const createRequest = object({ code: code(Supplier.CodeMaxLength), ...details });

const updateRequest = object(details);

const supplierQuery = z.object({ search: query.text(), isActive: query.boolean(), ...pagingShape });

export type SupplierDto = Omit<SupplierState, "version">;

export interface PerformanceDto extends Period, DeliveryPerformance {
  supplierId: number;
}

export class SupplierService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<SupplierDto> {
    const filter = parse(supplierQuery, input);
    return this.#uow.read((tx) => mapPage(tx.suppliers.list(filter), supplierDto));
  }

  get(id: number): SupplierDto {
    return this.#uow.read((tx) => supplierDto(found(tx.suppliers.get(id), "Supplier", id)));
  }

  /** How the supplier kept to its lead times on orders completed in a period. */
  performance(id: number, input: unknown): PerformanceDto {
    const request = parse(periodQuery, input);
    return this.#uow.read((tx) => {
      found(tx.suppliers.get(id), "Supplier", id);
      const period = periodOf(request, tx.now);
      return { supplierId: id, ...period, ...deliveryPerformance(tx.orders.deliveries(id, period.from, period.to)) };
    });
  }

  create(actor: string, input: unknown): Promise<SupplierDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const supplier = Supplier.create(request.code, request, tx.now);
      if (tx.suppliers.codeTaken(supplier.code)) {
        throw new ConflictError(`Supplier code ${supplier.code} is already in use.`);
      }
      tx.suppliers.add(supplier);
      tx.save();
      return supplierDto(supplier);
    });
  }

  update(actor: string, id: number, input: unknown): Promise<SupplierDto> {
    const request = parse(updateRequest, input);
    return this.#change(actor, id, (supplier) => supplier.update(request));
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<SupplierDto> {
    return this.#change(actor, id, (supplier) => supplier.setActive(isActive));
  }

  #change(actor: string, id: number, change: (supplier: Supplier) => void): Promise<SupplierDto> {
    return this.#uow.write(actor, (tx) => {
      const supplier = found(tx.suppliers.get(id), "Supplier", id);
      change(supplier);
      return supplierDto(supplier);
    });
  }
}

function supplierDto(supplier: Supplier): SupplierDto {
  const { version: _version, ...state } = supplier.state;
  return { ...state, id: supplier.id };
}
