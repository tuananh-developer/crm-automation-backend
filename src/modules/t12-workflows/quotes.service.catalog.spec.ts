import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '../users/enums/user.enum.js';
import { QuotesService } from './quotes.service.js';

describe('QuotesService catalog management', () => {
  const emptyRepository = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
  };
  const catalog = {
    find: jest.fn().mockResolvedValue([]),
  };
  let service: QuotesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new QuotesService(
      emptyRepository as never,
      emptyRepository as never,
      emptyRepository as never,
      catalog as never,
      emptyRepository as never,
      emptyRepository as never,
      emptyRepository as never,
      emptyRepository as never,
      emptyRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it('returns active and inactive catalog items to Admin in SKU order', async () => {
    const items = [
      { id: '1', sku: 'A-001', isActive: true },
      { id: '2', sku: 'B-001', isActive: false },
    ];
    catalog.find.mockResolvedValue(items);

    await expect(
      service.listCatalogForManagement({ id: 'admin-1', role: UserRole.ADMIN } as never),
    ).resolves.toEqual(items);
    expect(catalog.find).toHaveBeenCalledWith({ order: { sku: 'ASC' } });
  });

  it('rejects catalog management listing for non-Admin users', async () => {
    await expect(
      service.listCatalogForManagement({ id: 'sales-1', role: UserRole.SALES } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(catalog.find).not.toHaveBeenCalled();
  });
});
