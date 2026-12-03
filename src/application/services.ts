import { AuditService } from "./audit/audit-service.js";
import { ItemService } from "./items/item-service.js";
import { StockService } from "./items/stock-service.js";
import { OrderService } from "./orders/order-service.js";
import { PlanningService } from "./planning/planning-service.js";
import type { AppUnitOfWork, Repositories } from "./repositories.js";
import { SupplierService } from "./suppliers/supplier-service.js";

export interface Services {
  suppliers: SupplierService;
  items: ItemService;
  stock: StockService;
  orders: OrderService;
  planning: PlanningService;
  audit: AuditService<Repositories>;
}

export function createServices(uow: AppUnitOfWork): Services {
  return {
    suppliers: new SupplierService(uow),
    items: new ItemService(uow),
    stock: new StockService(uow),
    orders: new OrderService(uow),
    planning: new PlanningService(uow),
    audit: new AuditService(uow),
  };
}
