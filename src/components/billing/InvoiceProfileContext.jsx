import { createContext, useContext } from 'react';

export const InvoiceProfileContext = createContext({});
export const useInvoiceProfile = () => useContext(InvoiceProfileContext) || {};
