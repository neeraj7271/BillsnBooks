import { CompanyService } from './company.service';

describe('CompanyService paging & search', () => {
  it('returns paginated envelope when paginated=true and passes search/limit/offset', async () => {
    const mockQb: any = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getCount: jest.fn().mockResolvedValue(650),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([{ id: 'comp-2' }, { id: 'comp-1' }]),
    };
    const mockQr: any = {
      manager: {
        createQueryBuilder: jest.fn().mockReturnValue(mockQb),
        find: jest.fn().mockResolvedValue([
          { id: 'comp-1', tenantId: 't1', legalName: 'Alpha', branches: [], financialYears: [] },
          { id: 'comp-2', tenantId: 't1', legalName: 'Beta', branches: [], financialYears: [] },
        ]),
      },
    };
    const uow: any = { executeInTransaction: (fn: any) => fn(mockQr) };
    const service = new CompanyService(uow, {} as any, {} as any);

    const res = await service.listCompanies('t1', {
      search: 'Beta',
      page: 2,
      limit: 25,
      paginated: true,
    });

    expect(mockQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('ILIKE :pattern'),
      expect.objectContaining({ pattern: '%Beta%' }),
    );
    expect(mockQb.skip).toHaveBeenCalledWith(25);
    expect(mockQb.take).toHaveBeenCalledWith(25);
    expect(res.total).toBe(650);
    expect(res.page).toBe(2);
    expect(res.pageSize).toBe(25);
    expect(res.totalPages).toBe(26);
    expect(res.items.map((i: any) => i.id)).toEqual(['comp-2', 'comp-1']);
  });

  it('returns plain array when paginated is false (backward-compatible)', async () => {
    const mockQb: any = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([{ id: 'comp-1' }]),
    };
    const mockQr: any = {
      manager: {
        createQueryBuilder: jest.fn().mockReturnValue(mockQb),
        find: jest.fn().mockResolvedValue([
          { id: 'comp-1', tenantId: 't1', legalName: 'Alpha', branches: [], financialYears: [] },
        ]),
      },
    };
    const uow: any = { executeInTransaction: (fn: any) => fn(mockQr) };
    const service = new CompanyService(uow, {} as any, {} as any);

    const res = await service.listCompanies('t1', { limit: 50 });
    expect(Array.isArray(res)).toBe(true);
    expect(mockQb.take).toHaveBeenCalledWith(50);
    expect(res[0].id).toBe('comp-1');
  });
});
