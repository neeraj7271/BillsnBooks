import React from 'react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter, Button, Select, Badge, DataTable, ColumnDef } from '@platform/ui';
import { Sparkles, ArrowLeft } from 'lucide-react';
import { CANONICAL_IMPORT_FIELDS } from '@platform/shared-types';

/** Fields a register cannot be validated without. Each entry is "any of" these keys. */
const REQUIRED_BY_TYPE: Record<string, Array<{ label: string; anyOf: string[] }>> = {
  SALES_REGISTER: [
    { label: 'Invoice / Voucher No', anyOf: ['voucherNumber'] },
    { label: 'Date', anyOf: ['date'] },
    { label: 'Party name', anyOf: ['partyName'] },
    { label: 'Taxable value or Invoice total', anyOf: ['taxableAmount', 'totalAmount'] },
  ],
  PURCHASE_REGISTER: [
    { label: 'Bill / Voucher No', anyOf: ['voucherNumber'] },
    { label: 'Date', anyOf: ['date'] },
    { label: 'Vendor name', anyOf: ['partyName'] },
    { label: 'Taxable value or Bill total', anyOf: ['taxableAmount', 'totalAmount'] },
  ],
  BANK_STATEMENT: [
    { label: 'Date', anyOf: ['date'] },
    { label: 'Withdrawal or Deposit amount', anyOf: ['debitAmount', 'creditAmount'] },
  ],
};

const BANK_ONLY = new Set(['debitAmount', 'creditAmount']);
const REGISTER_ONLY = new Set(['partyGstin', 'placeOfSupply', 'hsnCode', 'taxableAmount', 'cgstAmount', 'sgstAmount', 'igstAmount', 'totalAmount', 'taxRate']);

/** Mapping problems: missing required fields and fields assigned to more than one column. */
export function mappingProblems(importType: string, mapping: Record<string, string>) {
  const used = Object.values(mapping).filter(Boolean);
  const missing = (REQUIRED_BY_TYPE[importType] || []).filter((r) => !r.anyOf.some((k) => used.includes(k))).map((r) => r.label);
  const counts = new Map<string, number>();
  used.forEach((k) => counts.set(k, (counts.get(k) || 0) + 1));
  const duplicates = Array.from(counts.entries()).filter(([, n]) => n > 1).map(([k]) => CANONICAL_IMPORT_FIELDS.find((f) => f.key === k)?.label || k);
  return { missing, duplicates };
}

interface Step2MappingProps {
  importType: string;
  detectedHeaders: string[];
  sampleRows: Record<string, any>[];
  mapping: Record<string, string>;
  mappingSaving: boolean;
  onMappingChange: (header: string, canonicalField: string) => void;
  onBack: () => void;
  onSaveMapping: () => void;
}

export function Step2Mapping({ importType, detectedHeaders, sampleRows, mapping, mappingSaving, onMappingChange, onBack, onSaveMapping }: Step2MappingProps) {
  const isBank = importType === 'BANK_STATEMENT';
  const fields = CANONICAL_IMPORT_FIELDS.filter((f) => (isBank ? !REGISTER_ONLY.has(f.key) : !BANK_ONLY.has(f.key)));
  const { missing, duplicates } = mappingProblems(importType, mapping);
  const takenBy = (key: string, header: string) => Object.entries(mapping).find(([h, k]) => k === key && h !== header)?.[0];

  const optionsFor = (header: string) => [
    { label: '-- Do Not Map (Ignore) --', value: '' },
    ...fields.map((f) => {
      const other = takenBy(f.key, header);
      return { label: `${f.label}${other ? ` — already used by "${other}"` : ''}`, value: f.key };
    }),
  ];

  const sample = (header: string) =>
    sampleRows
      .map((r) => String(r?.[header] ?? '').trim())
      .filter(Boolean)
      .slice(0, 2)
      .join(' · ');

  const columns: ColumnDef<{ header: string }>[] = [
    {
      key: 'header',
      header: 'Column in your file',
      cell: (row) => (
        <div>
          <span className="font-mono font-semibold text-primary">{row.header}</span>
          <span className="block text-[11px] text-muted truncate max-w-[260px]" title={sample(row.header)}>
            {sample(row.header) || 'empty in the first rows'}
          </span>
        </div>
      ),
    },
    {
      key: 'canonicalField',
      header: 'Maps to',
      cell: (row) => (
        <div className="min-w-[260px]">
          <Select size="sm" className="w-full min-w-0" value={mapping[row.header] || ''} onValueChange={(val) => onMappingChange(row.header, val)} options={optionsFor(row.header)} />
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      align: 'center',
      cell: (row) => {
        const key = mapping[row.header];
        if (!key) return <Badge variant="neutral" size="xs">Ignored</Badge>;
        if (takenBy(key, row.header)) return <Badge variant="danger" size="xs">Duplicate</Badge>;
        return <Badge variant="success" size="xs">Mapped</Badge>;
      },
    },
  ];

  const blocked = missing.length > 0 || duplicates.length > 0;
  const mappedCount = Object.values(mapping).filter(Boolean).length;
  const recommendedMissing = isBank
    ? []
    : [
        { key: 'partyGstin', label: 'Party GSTIN' },
        { key: 'placeOfSupply', label: 'Place of Supply' },
        { key: 'hsnCode', label: 'HSN / SAC' },
      ].filter((f) => !Object.values(mapping).includes(f.key));

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Step 2: Map Columns</CardTitle>
            <CardDescription>Tell us which column holds which field. Sample values from your file are shown under each column name.</CardDescription>
          </div>
          <Badge variant="neutral" size="sm">
            {mappedCount} of {detectedHeaders.length} columns mapped
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {blocked && (
          <div role="alert" className="p-3 rounded-xl bg-status-warning-subtle border border-subtle text-xs text-status-warning-text space-y-1">
            {missing.length > 0 && <div>Map these required fields: {missing.join(', ')}.</div>}
            {duplicates.length > 0 && <div>Each field can be mapped to only one column: {duplicates.join(', ')}.</div>}
          </div>
        )}
        {!blocked && recommendedMissing.length > 0 && (
          <div className="p-3 rounded-xl bg-status-info-subtle/50 border border-subtle text-xs text-status-info-text">
            Optional GST tip: mapping <strong>{recommendedMissing.map((f) => f.label).join(', ')}</strong> improves automatic GSTIN &amp; Place of Supply validation.
          </div>
        )}
        <DataTable
          columns={columns}
          data={detectedHeaders.map((header) => ({ header }))}
          showPagination={false}
          density="compact"
          emptyTitle="No headers detected"
          emptyDescription="Please upload a valid CSV or Excel file with a header row."
        />
      </CardContent>

      <CardFooter className="justify-between">
        <Button variant="outline" size="sm" onClick={onBack} leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}>
          Back to Upload
        </Button>
        <Button variant="primary" size="md" loading={mappingSaving} disabled={blocked || mappingSaving} onClick={onSaveMapping} leftIcon={<Sparkles className="h-4 w-4" />}>
          Validate Rows
        </Button>
      </CardFooter>
    </Card>
  );
}
