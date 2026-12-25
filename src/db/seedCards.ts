export const CASH_ACCOUNT_ID = 'cash';

export const defaultAccounts = [
  ['credit-1', 'Credit Card 1', 'credit'],
  ['credit-2', 'Credit Card 2', 'credit'],
  ['credit-3', 'Credit Card 3', 'credit'],
  ['debit-1', 'Debit Card 1', 'debit'],
  ['debit-2', 'Debit Card 2', 'debit'],
  ['upi', 'UPI', 'upi'],
  [CASH_ACCOUNT_ID, 'Cash', 'cash'],
] as const;
