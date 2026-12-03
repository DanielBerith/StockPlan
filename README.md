# StockPlan

Inventory reorder planning. It keeps the stock of every item, works out from its usage when to reorder and how much, and
follows the purchase orders until they are delivered.

Backend only: a TypeScript HTTP API on Node.js with Fastify, Drizzle ORM and SQLite
(better-sqlite3), split into domain, application, infrastructure and api layers, with Vitest
unit and integration tests.

## How a reorder is worked out

| Figure | Calculation |
| --- | --- |
| Average usage | What was issued per day over the item's window of full days, 90 by default |
| Safety stock | Deviation of the usage per day × √lead time × the factor for the service level, or a fixed quantity |
| Reorder point | Average usage × lead time + safety stock |
| Stock position | On hand + still to come on open purchase orders |

An item is low once its position is at or below the reorder point. The suggestion then fills it up to the reorder point
plus a number of days of cover, rounded up to the minimum order quantity and the order multiple.

## What is built

- **Suppliers**, with how well they kept to their lead times.
- **Items** with a lead time, minimum order quantity, order multiple and planning rules.
  `GET /api/items/{id}/plan` shows what other rules would do without changing the item.
- **Stock movements**: receipts, issues and adjustments, also by entering what was counted. Stock never goes below zero.
  A movement is corrected by reversing it, and reversed issues don't count as usage.
- **Reorder suggestions**, the most urgent first. Converting them makes one purchase order per supplier.
- **Purchase orders** with the statuses `Ordered → PartiallyReceived → Received`. An order can be `Cancelled` before
  the first delivery and `Closed` when the rest won't come. Any other change is rejected with `409 Conflict`.
  - The lines can change until the first delivery.
  - Reversing a receipt puts the quantity back on the order.
- **Daily job** that finds items that became low and orders that are late, at start-up and then at a set time.
- **Reports**: projected stock with the orders to come, monthly history per item, stock value, and stock nobody uses.
- **Concurrency**: every write runs in one SQLite transaction that takes the write lock before it reads, so issues at
  the same moment can't take more than there is. Saving a stale copy returns `409 Conflict`.
- **Audit trail**: every insert, update and delete is written to an audit table in the same transaction, with the
  changed values, the time and the actor from the `X-Actor` header. Entity types are the class names, such as
  `Item`, `StockMovement`, `PurchaseOrder` and `PurchaseOrderLine`.
- **Domain events**, published after the transaction commits to any handler registered on the event dispatcher:
  - `ItemBelowReorderPoint`, with the suggested quantity;
  - `ItemOutOfStock`, with what is on order;
  - `PurchaseOrderOverdue`.

  Each is published once, when the item or order gets there.

  The server only logs them; they are the hook for the features below.
- **Lists**: every list endpoint supports filters plus `page` and `pageSize` (max 100).
- **Seed data**: four months of receipts, issues and orders for six items: some fine, some low and one out of stock, with an
  order in every status.

## Not built yet

These are deliberately left for later. The domain events above and the design leave room for them:

- Seasonal forecasting
- Multiple warehouses
- Supplier price breaks
- ABC classification
- Batches and expiry dates

Authentication is also outside the current scope: the `X-Actor` header only labels audit entries and records.

## Requirements

- Node.js 22 or later, with npm

## Build, run and test

From the repository root:

```bash
npm install
npm run build
npm test
npm start
```

`npm test` runs the unit and integration tests; `npm run test:unit` and `npm run test:integration` run one
group, and `npm run typecheck` checks the types of the source and the tests. `npm run dev` starts the API
from the TypeScript sources without a build.

The API listens on `http://localhost:5094`. On start-up it applies the migrations in `drizzle/` to a SQLite
file named `stockplan.db` in the current folder, then loads the seed data if the database is empty. Delete
the file to start over.

Settings are read from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5094` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATABASE_PATH` | `stockplan.db` | SQLite database file |
| `SEED_SAMPLE_DATA` | `true` | Load sample data into an empty database |
| `DAILY_JOB_ENABLED` | `true` | Check the stock and orders every day |
| `DAILY_JOB_TIME` | `03:00` | When to check them, in UTC |
| `LOG_LEVEL` | `info` | Log level (`fatal`, `error`, `warn`, `info`, `debug`) |

To add a migration after changing `src/infrastructure/persistence/schema.ts`:

```bash
npm run db:generate
```

## Example requests

The ids refer to the seed data in a new database: item 4 is `BELT-110`, which ran out, and item 3 is `FILTER-20`, which is
low. Both come from supplier 2.

```bash
# What to order, and what one item needs
curl http://localhost:5094/api/suggestions
curl http://localhost:5094/api/items/4

# Turn both suggestions into a purchase order
curl -X POST http://localhost:5094/api/suggestions/order -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"lines":[{"itemId":4},{"itemId":3,"quantity":40}]}'

# Receive part of it, then the rest
curl -X POST http://localhost:5094/api/orders/6/receive -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d '{"lines":[{"itemId":3,"quantity":15}]}'
curl -X POST http://localhost:5094/api/orders/6/receive -H "X-Actor: user2"

# Issue stock, and correct it after a count
curl -X POST http://localhost:5094/api/items/3/issue -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d '{"quantity":3,"note":"Job 2001"}'
curl -X POST http://localhost:5094/api/items/3/count -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d '{"counted":40,"note":"Shelf count"}'

# What a longer lead time would do, and the stock over the next weeks
curl "http://localhost:5094/api/items/3/plan?leadTimeDays=28"
curl "http://localhost:5094/api/items/3/projection?days=14"

# Late orders, suppliers, stock value, and what happened to the order
curl "http://localhost:5094/api/orders?isOverdue=true"
curl http://localhost:5094/api/suppliers/1/performance
curl http://localhost:5094/api/stock-value
curl "http://localhost:5094/api/audit?entityType=PurchaseOrder&entityId=6"
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/suppliers` | List (`search`, `isActive`, paging) |
| GET | `/api/suppliers/{id}` | One supplier |
| GET | `/api/suppliers/{id}/performance` | Deliveries compared with the promised dates (`from`, `to`) |
| POST | `/api/suppliers` | Create (`code`, `name`, optional `email`) |
| PUT | `/api/suppliers/{id}` | Change the name and email |
| POST | `/api/suppliers/{id}/activate`, `/deactivate` | Change the active flag |
| GET | `/api/items` | List (`search`, `supplierId`, `isActive`, `isLow`, `isOut`, paging) |
| GET | `/api/items/{id}` | One item with its plan |
| GET | `/api/items/{id}/plan` | The plan with other rules (`leadTimeDays`, `serviceLevel`, `coverDays`, `minimumOrder`, `orderMultiple`) |
| GET | `/api/items/{id}/projection` | Expected stock per day (`days`) |
| GET | `/api/items/{id}/history` | Stock and movements per month (`months`) |
| POST | `/api/items` | Create (`code`, `name`, `supplierId`, `unitCost`, `leadTimeDays`, optional planning rules) |
| PUT | `/api/items/{id}` | Change everything but the code |
| POST | `/api/items/{id}/activate`, `/deactivate` | Change the active flag |
| POST | `/api/items/{id}/receive`, `/issue` | Move stock (`quantity`, optional `note`) |
| POST | `/api/items/{id}/adjust` | Add or remove stock (`quantity`, `note`) |
| POST | `/api/items/{id}/count` | Set the stock to a count (`counted`, `note`) |
| GET | `/api/movements` | List (`itemId`, `orderId`, `kind`, `from`, `to`, paging) |
| POST | `/api/movements/{id}/reverse` | Undo a movement (`note`) |
| GET | `/api/suggestions` | What to order now (`supplierId`, paging) |
| POST | `/api/suggestions/order` | Order suggested items (`lines` with `itemId` and optional `quantity`) |
| GET | `/api/orders` | List (`supplierId`, `itemId`, `status`, `isOverdue`, paging) |
| GET | `/api/orders/{id}` | One purchase order with its lines |
| POST | `/api/orders` | Order (`supplierId`, `lines` with `itemId` and `quantity`) |
| PUT | `/api/orders/{id}` | Replace the lines before the first delivery |
| POST | `/api/orders/{id}/receive` | Receive everything, or the given `lines` |
| POST | `/api/orders/{id}/reschedule` | Expect it on another date (`expectedOn`) |
| POST | `/api/orders/{id}/cancel`, `/close` | End it early (`reason`) |
| GET | `/api/stock-value` | Stock value and levels, per supplier |
| GET | `/api/idle-stock` | Stock without issues (`days`, paging) |
| POST | `/api/stock-checks` | Run the daily check now |
| GET | `/api/audit` | Audit entries (`entityType`, `entityId`, `action`, `actor`, `from`, `to`, paging) |

Errors use problem details:

- `400` for invalid input, with field errors, and for unreadable bodies or query values.
- `404` for unknown records.
- `409` for invalid status changes, with a `code`, and for duplicates and stale updates.
- `422` for broken business rules, with a `code` such as `not_enough_stock`, `quantity_not_orderable`
  or `more_than_ordered`.

## Project layout

```
src/
  domain/          Usage, replenishment, stock movements, purchase orders
  application/     Use cases, request validation, paging, DTOs, repository ports
  infrastructure/  Drizzle schema and repositories, change tracking with audit, events, daily job, seed data
  api/             Fastify routes, error mapping, settings, server start-up
drizzle/           Generated SQL migrations
test/
  unit/            Domain and validation rules, no database
  integration/     The HTTP API against an in-memory SQLite database, including concurrent requests
```

The calculations live in plain functions and classes without database access. Routes only read the request
and call an application service. Times come from a `Clock`, so tests use a manual clock.

## License

Released under the MIT License. See [LICENSE](LICENSE).
