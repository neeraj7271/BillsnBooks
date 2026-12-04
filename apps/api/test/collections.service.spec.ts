import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { CollectionsService } from '../src/modules/collections/collections.service';
import { UnitOfWorkService } from '../src/infrastructure/persistence/unit-of-work/unit-of-work.service';
import { VoucherService } from '../src/modules/voucher/voucher.service';
import { InvoiceService } from '../src/modules/invoice/invoice.service';
import { WhatsAppService } from '../src/modules/whatsapp/whatsapp.service';
import {
  RecurringFrequency,
  PaymentLinkProvider,
} from '@platform/shared-types';

describe('CollectionsService', () => {
  let service: CollectionsService;

  const mockUow = {
    executeInTransaction: jest.fn((callback) => {
      const mockQr = {
        manager: {
          createQueryBuilder: jest.fn(),
          findOne: jest.fn(),
          find: jest.fn(),
          create: jest.fn((entityClass, data) => ({ id: 'mock-id', ...data })),
          save: jest.fn((entityClass, data) => Promise.resolve(data)),
        },
      };
      return callback(mockQr);
    }),
  };

  const mockVoucherService = {
    createAndPostVoucher: jest.fn(),
  };

  const mockInvoiceService = {
    createInvoice: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CollectionsService,
        { provide: UnitOfWorkService, useValue: mockUow },
        { provide: VoucherService, useValue: mockVoucherService },
        { provide: InvoiceService, useValue: mockInvoiceService },
        { provide: WhatsAppService, useValue: { queueReminder: jest.fn() } },
      ],
    }).compile();

    service = module.get<CollectionsService>(CollectionsService);
    jest.clearAllMocks();
  });

  describe('Settlement Reconciliation Invariant', () => {
    it('should throw BadRequestException if gross - fee - tax != net', async () => {
      await expect(
        service.reconcileSettlement(
          'tenant-1',
          'company-1',
          'user-1',
          {
            provider: PaymentLinkProvider.RAZORPAY,
            settlementId: 'set_123',
            settlementDate: '2026-10-31',
            grossAmount: '10000.00',
            feeAmount: '200.00',
            taxOnFee: '36.00',
            netCreditAmount: '9500.00', // Intentionally wrong! 10000 - 200 - 36 = 9764.00
            bankReference: 'UTR99887766',
          },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should pass validation when gross - fee - tax == net', async () => {
      // Mock branches, FY, ledgers
      const mockQr = {
        manager: {
          findOne: jest.fn().mockImplementation((entityClass) => {
            return Promise.resolve({
              id: 'mock-entity-id',
              code: 'LED-TEST',
              name: 'Test Ledger',
              isBankOrCash: true,
            });
          }),
          createQueryBuilder: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue({
              id: 'fy-1',
              name: 'FY 2026-27',
            }),
          }),
          create: jest.fn((_, data) => ({ id: 'settle-1', ...data })),
          save: jest.fn((_, data) => Promise.resolve(data)),
        },
      };

      mockUow.executeInTransaction.mockImplementation((cb) => cb(mockQr));
      mockVoucherService.createAndPostVoucher.mockResolvedValue({
        id: 'voucher-settle-1',
        voucherNumber: 'SETTLE/0001',
      });

      const result = await service.reconcileSettlement(
        'tenant-1',
        'company-1',
        'user-1',
        {
          provider: PaymentLinkProvider.RAZORPAY,
          settlementId: 'set_correct_123',
          settlementDate: '2026-10-31',
          grossAmount: '10000.00',
          feeAmount: '200.00',
          taxOnFee: '36.00',
          netCreditAmount: '9764.00', // Exact: 10000 - 200 - 36 = 9764
          bankReference: 'UTR11223344',
        },
      );

      expect(result).toBeDefined();
      expect(result.settlementId).toBe('set_correct_123');
      expect(mockVoucherService.createAndPostVoucher).toHaveBeenCalled();
    });
  });

  describe('Next Run Date Scheduling', () => {
    it('should correctly advance dates for different recurring frequencies', () => {
      const calc = (service as any).calculateNextRunDate.bind(service);

      expect(calc('2026-01-01', RecurringFrequency.WEEKLY)).toBe('2026-01-08');
      expect(calc('2026-01-01', RecurringFrequency.MONTHLY)).toBe('2026-02-01');
      expect(calc('2026-01-01', RecurringFrequency.QUARTERLY)).toBe('2026-04-01');
      expect(calc('2026-01-01', RecurringFrequency.ANNUAL)).toBe('2027-01-01');
    });

    it('should return invoice ageing breakdown with promise-to-pay statuses', async () => {
      const mockInvoices = [
        {
          id: 'inv-1',
          invoiceNumber: 'INV-00001',
          partyId: 'party-1',
          party: { name: 'Acme Corp', gstin: '27AABCU9603R1ZM' },
          invoiceDate: '2026-10-01',
          dueDate: '2026-10-15',
          totalAmount: '25000.00',
          promiseToPayDate: '2026-10-25', // Passed -> BROKEN
          promiseToPayNotes: 'Cheque promised by 25th',
        },
        {
          id: 'inv-2',
          invoiceNumber: 'INV-00002',
          partyId: 'party-2',
          party: { name: 'Beta Ltd' },
          invoiceDate: '2026-10-20',
          dueDate: '2026-11-05',
          totalAmount: '50000.00',
          promiseToPayDate: '2026-11-10', // Future -> UPCOMING
          promiseToPayNotes: null,
        },
      ];

      // computeReceivables: 1) invoice rows with their receivable ledger, 2) ledger balances.
      const query = jest
        .fn()
        .mockResolvedValueOnce([
          { invoiceId: 'inv-1', invoiceNumber: 'INV-00001', partyId: 'party-1', status: 'ISSUED', date: '2026-10-01', dueDate: '2026-10-15', amount: '25000.00', ledgerId: 'led-1' },
          { invoiceId: 'inv-2', invoiceNumber: 'INV-00002', partyId: 'party-2', status: 'ISSUED', date: '2026-10-20', dueDate: '2026-11-05', amount: '50000.00', ledgerId: 'led-2' },
        ])
        .mockResolvedValueOnce([
          { ledgerId: 'led-1', opening: '0', net: '10000.00' }, // part-paid: 15,000 received
          { ledgerId: 'led-2', opening: '0', net: '50000.00' },
        ]);

      const mockQr = {
        query,
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue({
            leftJoinAndSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue(mockInvoices),
          }),
        },
      };

      mockUow.executeInTransaction.mockImplementation((cb) => cb(mockQr));

      const ageing = await service.getInvoicesAgeing('tenant-1', 'company-1', '2026-10-31');

      expect(ageing).toHaveLength(2);
      expect(ageing[0].promiseStatus).toBe('BROKEN');
      expect(ageing[0].promiseToPayNotes).toBe('Cheque promised by 25th');
      expect(ageing[0].outstandingAmount).toBe('10000.00');
      expect(ageing[0].overdueDays).toBe(16);
      expect(ageing[1].promiseStatus).toBe('UPCOMING');
      expect(ageing[1].outstandingAmount).toBe('50000.00');
      expect(ageing[1].overdueDays).toBe(0);
    });

    it('drops invoices fully settled through the ledger and keeps the newest unpaid ones (FIFO)', async () => {
      const query = jest
        .fn()
        .mockResolvedValueOnce([
          { invoiceId: 'a', invoiceNumber: 'A', partyId: 'p', status: 'ISSUED', date: '2026-08-01', dueDate: '2026-08-01', amount: '1000', ledgerId: 'L' },
          { invoiceId: 'b', invoiceNumber: 'B', partyId: 'p', status: 'ISSUED', date: '2026-09-01', dueDate: '2026-09-01', amount: '1000', ledgerId: 'L' },
          { invoiceId: 'c', invoiceNumber: 'C', partyId: 'p', status: 'PAID', date: '2026-09-15', dueDate: '2026-09-15', amount: '500', ledgerId: 'L' },
        ])
        .mockResolvedValueOnce([{ ledgerId: 'L', opening: '0', net: '1200' }]);
      const mockQr = {
        query,
        manager: {
          createQueryBuilder: jest.fn().mockReturnValue({
            leftJoinAndSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([
              { id: 'a', invoiceNumber: 'A', partyId: 'p', party: { name: 'P' } },
              { id: 'b', invoiceNumber: 'B', partyId: 'p', party: { name: 'P' } },
            ]),
          }),
        },
      };
      mockUow.executeInTransaction.mockImplementation((cb) => cb(mockQr));

      const summary = await service.getArAgeingSummary('t', 'c', '2026-10-31');
      expect(summary.totalOutstanding).toBe('1200.00');
      // Newest invoice B (1000) is fully open, oldest A carries the remaining 200.
      expect(summary.days31To60).toBe('1000.00');
      expect(summary.days90Plus).toBe('200.00'); // A was due 1 Aug: 91 days overdue
    });
  });
});

