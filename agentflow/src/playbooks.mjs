/** Starting points for an agent. Each one is a normal agent afterwards: every part can be edited. */
export const PLAYBOOKS = {
  quotes: {
    name: 'Quotations', department: 'Sales', summary: 'Reads a customer request, checks stock, prepares a quotation and asks before sending it.',
    instructions: 'Answer requests for prices from our customers.\n\n1. Look up the customer.\n2. Check stock and price for everything they asked for.\n3. Prepare a quotation with their agreed discount.\n4. Send it with a short, friendly message. Say when any item is short of stock and how long it takes to arrive.\n\nIf you cannot tell which product or how many they want, reply and ask. Do not guess.',
    tools: { find_customer: { mode: 'auto' }, check_stock: { mode: 'auto' }, create_quote: { mode: 'auto' }, send_quote: { mode: 'ask' }, send_reply: { mode: 'ask' }, create_task: { mode: 'auto' } }, daily: null, inbox: true,
    examples: [
      { label: 'A clear order', name: 'Mira Osei', email: 'mira@fernhill.example', subject: 'New studio', text: 'Hi, we are fitting out a new studio in March. Could you quote for 12 oak desks 160 cm, 24 task chairs and 12 monitor arms? Thanks, Mira' },
      { label: 'Not enough stock', name: 'Jonas Reed', email: 'jonas@northgate.example', subject: 'Lockers and lamps', text: 'Hello, please send a price for 10 lockers and 15 desk lamps. We have not ordered from you before.' },
      { label: 'An unclear request', name: 'Tom Alder', email: 'tom@quayside.example', subject: 'Chairs', text: 'We need 30 chairs for the clinic. What would that cost?' },
    ],
  },
  restock: {
    name: 'Restocking', department: 'Stock', summary: 'Finds products running low, drafts purchase orders and asks before sending them to suppliers.',
    instructions: 'Keep the stock list above its reorder levels.\n\n1. Find low stock.\n2. Draft one purchase order per supplier, using the suggested quantities.\n3. Send each order with a short message.\n\nIf nothing is low, say so and stop.',
    tools: { low_stock: { mode: 'auto' }, check_stock: { mode: 'auto' }, draft_order: { mode: 'auto' }, send_order: { mode: 'ask' }, create_task: { mode: 'auto' } }, daily: '08:00', inbox: false, examples: [],
  },
  reminders: {
    name: 'Payment reminders', department: 'Finance', summary: 'Finds overdue invoices, writes a reminder for each customer and asks before sending it.',
    instructions: 'Chase invoices that are past their due date.\n\n1. Find overdue invoices.\n2. Send one reminder per invoice. Be polite, and name the invoice, the amount and the due date.\n\nIf an invoice is more than 60 days late, leave a task for a person as well.',
    tools: { overdue_invoices: { mode: 'auto' }, send_reminder: { mode: 'ask' }, create_task: { mode: 'auto' } }, daily: '09:00', inbox: false, examples: [],
  },
};
export const DEPARTMENTS = ['Sales', 'Stock', 'Finance', 'Customer care', 'Operations', 'People'];
