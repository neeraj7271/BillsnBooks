import { BadRequestException, ForbiddenException, UnsupportedMediaTypeException } from '@nestjs/common';
import { SUPPORT_LIMITS, autoCloseDays, checkSupportFile, ticketRef } from '../src/modules/support/support.service';
import { TeamService } from '../src/modules/team/team.service';
import { ASSIGNABLE_ROLES } from '../src/common/auth/assignable-roles';

const file = (name: string, buffer: Buffer) => ({ originalname: name, mimetype: 'application/octet-stream', size: buffer.length, buffer });

describe('checkSupportFile', () => {
  it('accepts real files and stores the type from the extension, not the browser', () => {
    expect(checkSupportFile(file('a.pdf', Buffer.from('%PDF-1.7 rest')))).toBe('application/pdf');
    expect(checkSupportFile(file('s.PNG', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])))).toBe('image/png');
    expect(checkSupportFile(file('s.jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0])))).toBe('image/jpeg');
    expect(checkSupportFile(file('t.xlsx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0])))).toMatch(/spreadsheetml/);
    expect(checkSupportFile(file('d.csv', Buffer.from('a,b\n1,2')))).toBe('text/csv');
  });

  it('rejects other extensions, including HTML and SVG that could run scripts', () => {
    for (const n of ['x.html', 'x.svg', 'x.exe', 'x.js', 'noext']) {
      expect(() => checkSupportFile(file(n, Buffer.from('hello')))).toThrow(UnsupportedMediaTypeException);
    }
  });

  it('rejects files whose content does not match the extension', () => {
    expect(() => checkSupportFile(file('fake.pdf', Buffer.from('<html>')))).toThrow(UnsupportedMediaTypeException);
    expect(() => checkSupportFile(file('fake.png', Buffer.from('%PDF-1.7')))).toThrow(UnsupportedMediaTypeException);
    expect(() => checkSupportFile(file('bin.txt', Buffer.from([0x41, 0x00, 0x42])))).toThrow(UnsupportedMediaTypeException);
  });

  it('rejects empty and oversized files', () => {
    expect(() => checkSupportFile(file('e.pdf', Buffer.alloc(0)))).toThrow(BadRequestException);
    const big = { ...file('b.pdf', Buffer.from('%PDF-')), size: SUPPORT_LIMITS.fileBytes + 1 };
    expect(() => checkSupportFile(big)).toThrow(BadRequestException);
  });
});

describe('support helpers', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  it('formats ticket numbers', () => {
    expect(ticketRef('1001')).toBe('BB-1001');
  });
  it('auto-close days default to 7 and ignore bad values', () => {
    delete process.env.SUPPORT_AUTO_CLOSE_DAYS;
    expect(autoCloseDays()).toBe(7);
    process.env.SUPPORT_AUTO_CLOSE_DAYS = '0';
    expect(autoCloseDays()).toBe(7);
    process.env.SUPPORT_AUTO_CLOSE_DAYS = '14';
    expect(autoCloseDays()).toBe(14);
  });
});

describe('team role assignment (platform admin cannot be granted from the app)', () => {
  const user: any = { id: 'u2', tenantId: 't1', role: 'STAFF_ACCOUNTANT', isActive: true };
  const repo = { findOne: jest.fn(async () => ({ ...user })), save: jest.fn(async (u: any) => u), create: jest.fn((u: any) => u) };
  const manager: any = { getRepository: () => repo, findOne: jest.fn(async () => null) };
  const uow: any = { executeInTransaction: jest.fn(async (fn: any) => fn({ manager })) };
  const entitlements: any = { assertCanAdd: jest.fn() };
  const team = new TeamService(uow, {} as any, {} as any, entitlements);

  beforeEach(() => {
    repo.save.mockClear();
    repo.findOne.mockImplementation(async () => ({ ...user }));
  });

  it('only firm roles are assignable', () => {
    expect(ASSIGNABLE_ROLES).not.toContain('SUPER_ADMIN');
  });

  it('refuses to promote a member to SUPER_ADMIN', async () => {
    await expect(team.updateMember('t1', 'FIRM_PARTNER', 'u2', { role: 'SUPER_ADMIN' })).rejects.toThrow(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('refuses unknown roles but allows firm roles', async () => {
    await expect(team.updateMember('t1', 'FIRM_PARTNER', 'u2', { role: 'GOD_MODE' })).rejects.toThrow(BadRequestException);
    await team.updateMember('t1', 'FIRM_PARTNER', 'u2', { role: 'FIRM_ADMIN' });
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ role: 'FIRM_ADMIN' }));
  });

  it('a firm partner cannot change a platform admin account', async () => {
    repo.findOne.mockImplementation(async () => ({ ...user, role: 'SUPER_ADMIN' }));
    await expect(team.updateMember('t1', 'FIRM_PARTNER', 'u2', { role: 'STAFF_ACCOUNTANT' })).rejects.toThrow(ForbiddenException);
  });

  it('refuses SUPER_ADMIN when adding a member directly', async () => {
    await expect(
      team.addMemberDirectly('t1', 'FIRM_PARTNER', { email: 'x@y.in', password: 'Str0ng!Passw0rd#', role: 'SUPER_ADMIN' } as any),
    ).rejects.toThrow(BadRequestException);
  });
});
