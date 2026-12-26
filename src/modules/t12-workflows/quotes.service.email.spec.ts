import { BadRequestException, NotFoundException } from '@nestjs/common';
import { UserRole } from '../users/enums/user.enum.js';
import { Quote } from './entities/quote.entity.js';
import { QuoteItem } from './entities/quote-item.entity.js';
import { Lead } from '../leads/entities/lead.entity.js';
import { Customer } from '../customers/entities/customer.entity.js';
import { QuotesService } from './quotes.service.js';

describe('QuotesService email delivery', () => {
  const quoteId = '11111111-1111-4111-8111-111111111111';
  let quote: Quote;
  let quoteRepo: { findOne: jest.Mock; save: jest.Mock };
  let leadRepo: { findOne: jest.Mock };
  let customerRepo: { findOne: jest.Mock };
  let lineRepo: { find: jest.Mock };
  let dataSource: { transaction: jest.Mock };
  let mailTransport: { sendMail: jest.Mock; close: jest.Mock };
  let service: QuotesService;

  beforeEach(() => {
    quote = {
      id: quoteId,
      createdBy: 'sales-1',
      leadId: 'lead-1',
      customerId: null,
      title: 'CRM\nproposal',
      executiveSummary: 'Summary',
      body: 'Proposal body',
      currency: 'VND',
      subtotal: '100000.00',
      discountTotal: '0.00',
      taxTotal: '10000.00',
      totalAmount: '110000.00',
      status: 'APPROVED',
      approvalRequired: true,
      emailDeliveryStatus: 'NOT_SENT',
      emailDeliveryAttempts: 0,
      emailDeliveryStartedAt: null,
      emailSentTo: null,
      emailSentAt: null,
      emailProviderMessageId: null,
      emailLastError: null,
    } as Quote;

    quoteRepo = {
      findOne: jest.fn().mockImplementation(() => Promise.resolve(quote)),
      save: jest.fn().mockImplementation((value) => {
        Object.assign(quote, value);
        return Promise.resolve(quote);
      }),
    };
    leadRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 'lead-1',
        email: 'buyer@example.com',
      }),
    };
    customerRepo = { findOne: jest.fn() };
    lineRepo = {
      find: jest.fn().mockResolvedValue([{
        id: 'line-1',
        quoteId,
        nameSnapshot: 'CRM package',
        sku: 'CRM-001',
        quantity: 2,
        unitPriceSnapshot: '50000.00',
        taxRatePercent: '10.00',
        lineTotal: '110000.00',
      }]),
    };

    const manager = {
      getRepository: jest.fn((entity: { name: string }) => {
        if (entity === Quote) return quoteRepo;
        if (entity === Lead) return leadRepo;
        if (entity === Customer) return customerRepo;
        if (entity === QuoteItem) return lineRepo;
        throw new Error('Unexpected repository: ' + entity.name);
      }),
    };
    dataSource = {
      transaction: jest.fn((callback: (value: typeof manager) => Promise<unknown>) =>
        callback(manager),
      ),
    };
    mailTransport = {
      sendMail: jest.fn().mockResolvedValue({ messageId: '<quote-mail-1>' }),
      close: jest.fn(),
    };

    service = new QuotesService(
      {} as never,
      leadRepo as never,
      customerRepo as never,
      {} as never,
      quoteRepo as never,
      lineRepo as never,
      {} as never,
      {} as never,
      {} as never,
      dataSource as never,
      {} as never,
      {
        get: jest.fn((key: string) => ({
          SMTP_HOST: 'smtp.example.test',
          SMTP_FROM_EMAIL: 'quotes@example.test',
          SMTP_PORT: '587',
          SMTP_STARTTLS: 'true',
        } as Record<string, string>)[key]),
      } as never,
      {} as never,
      jest.fn().mockReturnValue(mailTransport),
    );
  });

  it('sends an approved quote to the Lead email and persists the provider receipt', async () => {
    const result = await service.sendQuote(quoteId, {
      id: 'sales-1',
      role: UserRole.SALES,
    } as never);

    expect(mailTransport.sendMail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'buyer@example.com',
      subject: 'Quotation: CRM proposal',
      text: expect.stringContaining('110.000'),
      html: expect.stringContaining('CRM QUOTATION'),
    }));
    expect(result).toMatchObject({
      quoteId,
      status: 'SENT',
      sentTo: 'buyer@example.com',
      providerMessageId: '<quote-mail-1>',
      attempts: 1,
      reused: false,
    });
    expect(quote.emailSentAt).toBeInstanceOf(Date);
    expect(mailTransport.close).toHaveBeenCalled();
  });

  it('does not send a quote awaiting approval', async () => {
    quote.status = 'PENDING_APPROVAL';

    await expect(service.sendQuote(quoteId, {
      id: 'sales-1',
      role: UserRole.SALES,
    } as never)).rejects.toBeInstanceOf(BadRequestException);

    expect(mailTransport.sendMail).not.toHaveBeenCalled();
  });

  it('does not expose or send another Sales user quote', async () => {
    await expect(service.sendQuote(quoteId, {
      id: 'sales-2',
      role: UserRole.SALES,
    } as never)).rejects.toBeInstanceOf(NotFoundException);

    expect(mailTransport.sendMail).not.toHaveBeenCalled();
  });

  it('returns PROCESSING for an active delivery claim without sending a second email', async () => {
    quote.emailDeliveryStatus = 'PROCESSING';
    quote.emailDeliveryStartedAt = new Date();

    const result = await service.sendQuote(quoteId, {
      id: 'sales-1',
      role: UserRole.SALES,
    } as never);

    expect(result).toMatchObject({
      status: 'PROCESSING',
      reused: true,
      sentTo: null,
    });
    expect(mailTransport.sendMail).not.toHaveBeenCalled();
  });

  it('marks an expired in-flight delivery UNKNOWN without resending it', async () => {
    quote.emailDeliveryStatus = 'PROCESSING';
    quote.emailDeliveryAttempts = 1;
    quote.emailDeliveryStartedAt = new Date(Date.now() - 5 * 60_000);

    const result = await service.sendQuote(quoteId, {
      id: 'sales-1',
      role: UserRole.SALES,
    } as never);

    expect(result).toMatchObject({
      status: 'UNKNOWN',
      reused: true,
      attempts: 1,
    });
    expect(quote.emailLastError).toBe('DELIVERY_OUTCOME_UNKNOWN');
    expect(mailTransport.sendMail).not.toHaveBeenCalled();
  });

  it('does not convert a lost DB acknowledgement after SMTP acceptance into a retryable failure', async () => {
    const originalTransaction = dataSource.transaction.getMockImplementation();
    if (!originalTransaction) throw new Error('Missing transaction mock');

    dataSource.transaction.mockImplementation((callback) => {
      if (dataSource.transaction.mock.calls.length === 2) {
        throw new Error('PostgreSQL unavailable after SMTP acceptance');
      }
      return originalTransaction(callback);
    });

    await expect(service.sendQuote(quoteId, {
      id: 'sales-1',
      role: UserRole.SALES,
    } as never)).rejects.toThrow('PostgreSQL unavailable after SMTP acceptance');

    expect(mailTransport.sendMail).toHaveBeenCalledTimes(1);
    expect(quote.emailDeliveryStatus).toBe('PROCESSING');
    expect(quote.emailLastError).toBeNull();
  });

  it('does not send a quote twice after a persisted SENT receipt', async () => {
    quote.emailDeliveryStatus = 'SENT';
    quote.emailSentTo = 'buyer@example.com';
    quote.emailSentAt = new Date();
    quote.emailProviderMessageId = '<already-sent>';

    const result = await service.sendQuote(quoteId, {
      id: 'sales-1',
      role: UserRole.SALES,
    } as never);

    expect(result).toMatchObject({
      status: 'SENT',
      reused: true,
      providerMessageId: '<already-sent>',
    });
    expect(mailTransport.sendMail).not.toHaveBeenCalled();
  });
});
