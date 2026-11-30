import { Injectable, BadRequestException } from '@nestjs/common';
import { UnitOfWorkService } from '../../infrastructure/persistence/unit-of-work/unit-of-work.service';
import { PartyOrmEntity } from '../../infrastructure/persistence/entities/party.orm-entity';
import { ItemOrmEntity } from '../../infrastructure/persistence/entities/item.orm-entity';
import { LedgerOrmEntity } from '../../infrastructure/persistence/entities/ledger.orm-entity';
import {
  PartyType,
  PartyRegistrationType,
  ItemType,
  GST_STATUTORY_UOM_LIST,
  GST_UQC_ALIASES,
  normalizeGstUqc,
} from '@platform/shared-types';
import { validateGstin, isValidStateCode } from '@platform/gst-rules';
import { Decimal } from 'decimal.js';
import { normalizePartyName } from './import-validation.service';
import { loadGroupIndex } from '../reports/report-helpers';

export interface MissingPartyItem {
  name: string;
  partyType: PartyType;
  gstin?: string;
  pan?: string;
  stateCode?: string;
  registrationType: PartyRegistrationType;
}

export interface MissingProductItem {
  name: string;
  itemType: ItemType;
  hsnSac?: string;
  uqc: string;
  taxRate: number;
  price?: number;
}

export interface MissingMastersScanResult {
  hasMissingMasters: boolean;
  missingParties: MissingPartyItem[];
  missingItems: MissingProductItem[];
  unmappedUnits: { rawUnit: string; suggestedUqc: string }[];
  existingPartiesCount: number;
  existingItemsCount: number;
}

export interface BulkResolveMastersDto {
  parties?: {
    name: string;
    partyType: PartyType;
    gstin?: string;
    pan?: string;
    stateCode: string;
    registrationType?: PartyRegistrationType;
  }[];
  items?: {
    name: string;
    itemType: ItemType;
    hsnSac?: string;
    uqc: string;
    taxRate: number;
    price?: number;
  }[];
}

@Injectable()
export class ImportMastersService {
  constructor(private readonly uow: UnitOfWorkService) {}

  /**
   * Scans parsed rows for parties, items, and units not currently in the database
   */
  public async scanMissingMasters(
    tenantId: string,
    companyId: string,
    rows: Record<string, any>[],
    importType: 'SALES' | 'PURCHASE' = 'SALES',
  ): Promise<MissingMastersScanResult> {
    return this.uow.executeInTransaction(async (qr) => {
      // 1. Collect unique names and metadata from rows
      const partyMap = new Map<string, { gstin?: string; pos?: string }>();
      const itemMap = new Map<string, { hsn?: string; uqc?: string; taxRate?: number; price?: number }>();
      const rawUnits = new Set<string>();

      for (const row of rows) {
        const partyName = String(row.partyName || row['Customer Name'] || row['Vendor Name'] || '').trim();
        const gstin = String(row.partyGstin || row.gstin || row['Customer GSTIN'] || row['Vendor GSTIN'] || '').trim().toUpperCase();
        const pos = String(row.placeOfSupply || row['Place of Supply'] || '').trim();

        if (partyName) {
          if (!partyMap.has(partyName.toLowerCase())) {
            partyMap.set(partyName.toLowerCase(), { gstin: gstin || undefined, pos: pos || undefined });
          }
        }

        const itemName = String(row.itemName || row['Item Name'] || '').trim();
        const hsn = String(row.hsnCode || row['HSN / SAC Code'] || row.hsn || '').trim();
        const uqc = String(row.uqc || row['Unit (UQC)'] || row.uom || '').trim().toUpperCase();
        const rawRate = row.taxRate ?? row['Tax Rate %'];
        const parsedRate = rawRate === undefined || rawRate === '' ? NaN : parseFloat(String(rawRate));
        const taxRate = Number.isFinite(parsedRate) ? parsedRate : 18;
        const rate = parseFloat(row.rate || row.price || row['Unit Price / Rate'] || '0') || 0;

        if (itemName) {
          if (!itemMap.has(itemName.toLowerCase())) {
            itemMap.set(itemName.toLowerCase(), {
              hsn: hsn || undefined,
              uqc: uqc || 'NOS',
              taxRate,
              price: rate,
            });
          }
        }

        if (uqc) {
          rawUnits.add(uqc);
        }
      }

      // 2. Query Existing Parties
      const existingParties = await qr.manager.find(PartyOrmEntity, {
        where: { tenantId, companyId, isActive: true },
        select: ['id', 'name', 'gstin'],
      });
      const existingPartyNames = new Set(existingParties.map((p) => normalizePartyName(p.name)));
      const existingPartyGstins = new Set(existingParties.filter((p) => p.gstin).map((p) => p.gstin!.toUpperCase()));

      // 3. Query Existing Items
      const existingItems = await qr.manager.find(ItemOrmEntity, {
        where: { tenantId, companyId, isActive: true },
        select: ['id', 'name', 'itemCode'],
      });
      const existingItemNames = new Set(existingItems.map((i) => i.name.trim().toLowerCase()));

      // 4. Identify Missing Parties
      const missingParties: MissingPartyItem[] = [];
      const defaultPartyType = importType === 'PURCHASE' ? PartyType.VENDOR : PartyType.CUSTOMER;

      for (const [lowerName, meta] of partyMap.entries()) {
        const isNameFound = existingPartyNames.has(normalizePartyName(lowerName)) || (!!meta.gstin && existingPartyGstins.has(meta.gstin));

        if (!isNameFound) {
          const originalName = rows.find((r) => {
            const n = String(r.partyName || r['Customer Name'] || r['Vendor Name'] || '').trim();
            return n.toLowerCase() === lowerName;
          });
          const displayName = originalName
            ? String(originalName.partyName || originalName['Customer Name'] || originalName['Vendor Name']).trim()
            : lowerName;

          let stateCode = '27';
          let pan: string | undefined;
          let registrationType = PartyRegistrationType.UNREGISTERED;

          if (meta.gstin && meta.gstin.length >= 2) {
            const rawState = meta.gstin.substring(0, 2);
            if (isValidStateCode(rawState)) {
              stateCode = rawState;
            }
            const gstinResult = validateGstin(meta.gstin);
            if (gstinResult.isValid) {
              stateCode = gstinResult.stateCode || rawState;
              pan = gstinResult.pan;
              registrationType = PartyRegistrationType.REGULAR;
            } else {
              registrationType = PartyRegistrationType.REGULAR;
              pan = meta.gstin.length >= 12 ? meta.gstin.substring(2, 12) : undefined;
            }
          } else if (meta.pos && isValidStateCode(meta.pos)) {
            stateCode = meta.pos;
          }

          missingParties.push({
            name: displayName,
            partyType: defaultPartyType,
            gstin: meta.gstin,
            pan,
            stateCode,
            registrationType,
          });
        }
      }

      // 5. Identify Missing Items
      const missingItems: MissingProductItem[] = [];
      for (const [lowerName, meta] of itemMap.entries()) {
        if (!existingItemNames.has(lowerName)) {
          const originalName = rows.find((r) => {
            const n = String(r.itemName || r['Item Name'] || '').trim();
            return n.toLowerCase() === lowerName;
          });
          const displayName = originalName
            ? String(originalName.itemName || originalName['Item Name']).trim()
            : lowerName;

          const isService = meta.hsn ? meta.hsn.startsWith('99') : false;
          missingItems.push({
            name: displayName,
            itemType: isService ? ItemType.SERVICES : ItemType.GOODS,
            hsnSac: meta.hsn,
            uqc: normalizeGstUqc(meta.uqc) || 'NOS',
            taxRate: meta.taxRate ?? 18,
            price: meta.price,
          });
        }
      }

      // 6. Check Unmapped Units
      const standardCodes = new Set(GST_STATUTORY_UOM_LIST.map((u) => u.code));
      const unmappedUnits: { rawUnit: string; suggestedUqc: string }[] = [];

      for (const raw of rawUnits) {
        if (!standardCodes.has(raw)) {
          const normalized = normalizeGstUqc(raw);
          unmappedUnits.push({
            rawUnit: raw,
            suggestedUqc: normalized,
          });
        }
      }

      return {
        hasMissingMasters: missingParties.length > 0 || missingItems.length > 0,
        missingParties,
        missingItems,
        unmappedUnits,
        existingPartiesCount: existingParties.length,
        existingItemsCount: existingItems.length,
      };
    });
  }

  /**
   * Bulk creates missing masters in one transaction.
   *
   * - Every new party gets its own ledger under Sundry Debtors (customers) or
   *   Sundry Creditors (vendors), so balances and ageing stay per party.
   * - Names / GSTINs that already exist are skipped, not duplicated.
   * - GSTIN, state code and GST rate are validated.
   */
  public async bulkResolveMasters(
    tenantId: string,
    companyId: string,
    payload: BulkResolveMastersDto,
  ): Promise<{ createdParties: number; createdItems: number; skipped: string[] }> {
    const parties = Array.isArray(payload?.parties) ? payload.parties : [];
    const items = Array.isArray(payload?.items) ? payload.items : [];
    if (parties.length + items.length === 0) throw new BadRequestException('Nothing to create.');
    if (parties.length + items.length > 2000) throw new BadRequestException('Create at most 2000 masters at a time.');

    return this.uow.executeInTransaction(async (qr) => {
      let createdParties = 0;
      let createdItems = 0;
      const skipped: string[] = [];
      const norm = (s: string) => normalizePartyName(s);

      if (parties.length > 0) {
        const groups = await loadGroupIndex(qr, tenantId, companyId);
        const groupFor = (key: string, name: string) =>
          [...groups.values()].find((g) => g.keys.has(key) || g.name.toLowerCase() === name)?.id;
        const debtorGroup = groupFor('GRP_SUNDRY_DEBTORS', 'sundry debtors');
        const creditorGroup = groupFor('GRP_SUNDRY_CREDITORS', 'sundry creditors');

        const existing: any[] = await qr.query(
          `SELECT name, gstin, party_code AS "partyCode" FROM parties WHERE tenant_id = $1 AND company_id = $2`,
          [tenantId, companyId],
        );
        const names = new Set(existing.map((p) => norm(p.name)));
        const gstins = new Set(existing.filter((p) => p.gstin).map((p) => String(p.gstin).toUpperCase()));
        const codes = new Set(existing.map((p) => p.partyCode).filter(Boolean));
        const nextCode = (prefix: string) => {
          let n = codes.size + 1;
          while (codes.has(`${prefix}-${String(n).padStart(4, '0')}`)) n++;
          const code = `${prefix}-${String(n).padStart(4, '0')}`;
          codes.add(code);
          return code;
        };

        for (const p of parties) {
          const name = String(p?.name || '').trim().slice(0, 200);
          if (!name) throw new BadRequestException('Every party needs a name.');
          const isVendor = p.partyType === PartyType.VENDOR;
          const gstin = p.gstin ? String(p.gstin).trim().toUpperCase() : '';
          if (gstin) {
            const g = validateGstin(gstin);
            if (!g.isValid) throw new BadRequestException(`Invalid GSTIN for '${name}': ${g.error}`);
          }
          const stateCode = gstin ? gstin.slice(0, 2) : String(p.stateCode || '').padStart(2, '0');
          if (!isValidStateCode(stateCode)) throw new BadRequestException(`Invalid state code for '${name}'.`);
          if (names.has(norm(name)) || (gstin && gstins.has(gstin))) {
            skipped.push(name);
            continue;
          }
          const groupId = isVendor ? creditorGroup : debtorGroup;
          if (!groupId) {
            throw new BadRequestException(`No ${isVendor ? 'Sundry Creditors' : 'Sundry Debtors'} group exists in this company's chart of accounts.`);
          }
          const partyCode = nextCode(isVendor ? 'VEND' : 'CUST');

          const ledger = await qr.manager.save(
            LedgerOrmEntity,
            qr.manager.create(LedgerOrmEntity, {
              tenantId,
              companyId,
              groupId,
              code: partyCode,
              name,
              currency: 'INR',
              openingBalance: new Decimal(0),
              currentBalance: new Decimal(0),
              isBankOrCash: false,
              isActive: true,
            } as any),
          );
          const regType = p.registrationType || (gstin ? PartyRegistrationType.REGULAR : PartyRegistrationType.UNREGISTERED);
          const party = await qr.manager.save(
            PartyOrmEntity,
            qr.manager.create(PartyOrmEntity, {
              tenantId,
              companyId,
              partyCode,
              name,
              partyType: p.partyType || PartyType.CUSTOMER,
              registrationType: regType,
              currency: 'INR',
              gstin: gstin || undefined,
              pan: (gstin ? gstin.slice(2, 12) : p.pan?.trim().toUpperCase()) || undefined,
              billingStateCode: stateCode,
              ledgerId: ledger.id,
              creditLimit: 0,
              paymentTermsDays: 30,
              isActive: true,
            }),
          );
          await qr.query(
            `INSERT INTO party_ledger_links (id, tenant_id, company_id, party_id, ledger_id, link_type) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`,
            [tenantId, companyId, party.id, ledger.id, isVendor ? 'PAYABLE_CREDITOR' : 'RECEIVABLE_DEBTOR'],
          );
          names.add(norm(name));
          if (gstin) gstins.add(gstin);
          createdParties++;
        }
      }

      if (items.length > 0) {
        const existingItems: any[] = await qr.query(
          `SELECT name, item_code AS "itemCode" FROM items WHERE tenant_id = $1 AND company_id = $2`,
          [tenantId, companyId],
        );
        const itemNames = new Set(existingItems.map((i) => norm(i.name)));
        const itemCodes = new Set(existingItems.map((i) => i.itemCode));
        const salesLedger = await qr.manager
          .createQueryBuilder(LedgerOrmEntity, 'ledger')
          .where('ledger.tenant_id = :tenantId', { tenantId })
          .andWhere('ledger.company_id = :companyId', { companyId })
          .andWhere(`ledger.system_key = 'LED_SALES_GST_DOMESTIC'`)
          .getOne();

        for (const item of items) {
          const name = String(item?.name || '').trim().slice(0, 200);
          if (!name) throw new BadRequestException('Every item needs a name.');
          const rate = Number(item.taxRate ?? 18);
          if (![0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28, 40].includes(rate)) throw new BadRequestException(`Invalid GST rate ${item.taxRate} for '${name}'.`);
          const hsn = String(item.hsnSac || '').replace(/[^0-9]/g, '');
          if (hsn && ![4, 6, 8].includes(hsn.length)) throw new BadRequestException(`Invalid HSN/SAC '${item.hsnSac}' for '${name}'.`);
          if (itemNames.has(norm(name))) {
            skipped.push(name);
            continue;
          }
          let n = itemCodes.size + 1;
          while (itemCodes.has(`ITEM-${String(n).padStart(4, '0')}`)) n++;
          const itemCode = `ITEM-${String(n).padStart(4, '0')}`;
          itemCodes.add(itemCode);
          const isService = item.itemType === ItemType.SERVICES || hsn.startsWith('99');

          await qr.manager.save(
            ItemOrmEntity,
            qr.manager.create(ItemOrmEntity, {
              tenantId,
              companyId,
              itemCode,
              name,
              type: isService ? ItemType.SERVICES : item.itemType || ItemType.GOODS,
              hsnSacCode: hsn || (isService ? '998311' : '0000'),
              uom: normalizeGstUqc(item.uqc) || 'NOS',
              unitPrice: new Decimal(Math.max(0, Number(item.price) || 0)),
              gstRatePercent: new Decimal(rate),
              cessRatePercent: new Decimal(0),
              salesLedgerId: salesLedger?.id,
              isActive: true,
            }),
          );
          itemNames.add(norm(name));
          createdItems++;
        }
      }

      return { createdParties, createdItems, skipped };
    });
  }
}
