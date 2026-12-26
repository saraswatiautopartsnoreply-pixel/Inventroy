import { registerSystemRoutes } from './system.js';
import { registerPartyAccountRoutes } from './party-accounts.js';
import { registerPartyReturnRoutes } from './party-returns.js';
import { registerTransactionRoutes } from './transactions.js';
import { registerInvoiceRoutes } from './invoices.js';
import { registerAuthRoutes } from './auth.js';
import { registerInventoryRoutes } from './inventory.js';
import { registerFitmentRoutes } from './fitment.js';
import { registerLocalFitmentRoutes } from './local-fitment.js';
import { registerProductManagementRoutes } from './product-management.js';
import { registerSalesRoutes } from './sales.js';
import { registerOrderListRoutes } from './order-list.js';
import { registerCreditBuyerRoutes } from './credit-buyers.js';
import { registerPurchaseRoutes } from './purchase-entries.js';
import { registerInventoryAssistantRoutes } from './inventory-assistant.js';
import { registerPackingRoutes } from './packing.js';
import { registerIntegrationRoutes } from './integrations.js';

export function registerApplicationRoutes(routeContext) {
  registerPartyAccountRoutes(routeContext);
  registerPartyReturnRoutes(routeContext);
  registerSystemRoutes(routeContext);
  registerTransactionRoutes(routeContext);
  registerInvoiceRoutes(routeContext);
  registerAuthRoutes(routeContext);
  registerInventoryRoutes(routeContext);
  registerFitmentRoutes(routeContext);
  registerLocalFitmentRoutes(routeContext);
  registerProductManagementRoutes(routeContext);
  registerOrderListRoutes(routeContext);
  registerSalesRoutes(routeContext);
  registerCreditBuyerRoutes(routeContext);
  registerPurchaseRoutes(routeContext);
  registerInventoryAssistantRoutes(routeContext);
  registerPackingRoutes(routeContext);
  registerIntegrationRoutes(routeContext);
}
