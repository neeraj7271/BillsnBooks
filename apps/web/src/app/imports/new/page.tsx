'use client';
import { logger } from '@/lib/logger';

import React, { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Badge, Button, toast } from '@platform/ui';
import { BackButton } from '@/components/back-button';
import { apiClient } from '@/lib/api-client';
import { useCompany } from '@/lib/company-context';
import { Step1Upload, checkImportFile } from './step1-upload';
import { Step2Mapping } from './step2-mapping';

/** Turns the API's { canonical: header } mapping into the UI's { header: canonical } form. */
function toUiMapping(apiMapping: Record<string, string> | undefined): Record<string, string> {
  const ui: Record<string, string> = {};
  for (const [canon, hdr] of Object.entries(apiMapping || {})) {
    if (hdr && canon !== 'bankLedgerId') ui[hdr] = canon;
  }
  return ui;
}

function NewImportWizard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const resumeBatchId = searchParams.get('batchId');
  const { activeCompanyId } = useCompany();
  const [currentStep, setCurrentStep] = useState<number>(1);

  // Step 1
  const [file, setFile] = useState<File | null>(null);
  const [importType, setImportType] = useState<string>('SALES_REGISTER');
  const [bankLedgerId, setBankLedgerId] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [masterResult, setMasterResult] = useState<{
    masterType: 'PARTIES_MASTER' | 'ITEMS_MASTER';
    totalParsed: number;
    createdParties: number;
    createdItems: number;
    skipped: string[];
  } | null>(null);

  // Step 2
  const [batchData, setBatchData] = useState<any | null>(null);
  const [detectedHeaders, setDetectedHeaders] = useState<string[]>([]);
  const [sampleRows, setSampleRows] = useState<Record<string, any>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mappingSaving, setMappingSaving] = useState(false);
  const [mappingError, setMappingError] = useState<string | null>(null);

  // Resume a batch whose columns were never mapped (e.g. page refreshed on step 2).
  useEffect(() => {
    if (!resumeBatchId || !activeCompanyId) return;
    apiClient
      .getImportBatch(activeCompanyId, resumeBatchId)
      .then((b) => {
        if (!b) return;
        if (b.status !== 'UPLOADED' && b.status !== 'MAPPING' && b.status !== 'READY_FOR_APPROVAL') {
          router.replace(`/imports/${b.id}/review`);
          return;
        }
        setBatchData(b);
        setImportType(b.importType);
        setBankLedgerId(b.columnMapping?.bankLedgerId || '');
        setDetectedHeaders(b.detectedHeaders || []);
        setSampleRows(b.sampleRows || []);
        setMapping(toUiMapping(b.columnMapping));
        setCurrentStep(2);
      })
      .catch((err) => setUploadError(err instanceof Error ? err.message : 'Could not load the import batch'));
  }, [resumeBatchId, activeCompanyId, router]);

  const handleFileSelected = (f: File | null) => {
    setUploadError(null);
    if (!f) {
      setFile(null);
      return;
    }
    const problem = checkImportFile(f);
    if (problem) {
      setFile(null);
      setUploadError(problem);
      return;
    }
    setFile(f);
  };

  const handleUpload = async () => {
    if (!file || uploading) return;
    if (!activeCompanyId) {
      setUploadError('No active company selected — pick a company first.');
      return;
    }
    setUploading(true);
    setUploadError(null);
    setMasterResult(null);
    try {
      if (importType === 'PARTIES_MASTER' || importType === 'ITEMS_MASTER') {
        const res = await apiClient.importMastersFile(activeCompanyId, file, importType);
        setMasterResult(res);
        setFile(null);
        const created = importType === 'PARTIES_MASTER' ? res.createdParties : res.createdItems;
        toast.success(
          `Imported ${created} ${importType === 'PARTIES_MASTER' ? 'parties' : 'items'} (${res.skipped.length} skipped as duplicates).`,
        );
        return;
      }
      const res = await apiClient.uploadImportFile(activeCompanyId, file, importType, bankLedgerId || undefined);
      setBatchData(res.batch);
      setDetectedHeaders(res.detectedHeaders || []);
      setSampleRows(res.sampleRows || []);
      setMapping(toUiMapping(res.recommendedMapping));
      setCurrentStep(2);
      // Keep the batch in the URL so a refresh resumes here instead of losing it.
      router.replace(`/imports/new?batchId=${res.batch.id}`);
    } catch (err: unknown) {
      logger.error('Import upload failed:', err);
      setUploadError(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleSaveMapping = async () => {
    if (!batchData?.id || mappingSaving) return;
    setMappingSaving(true);
    setMappingError(null);
    try {
      const apiMapping: Record<string, string> = {};
      for (const [header, canon] of Object.entries(mapping)) {
        if (canon) apiMapping[canon] = header;
      }
      const bank = bankLedgerId || batchData.columnMapping?.bankLedgerId;
      if (bank) apiMapping.bankLedgerId = bank;
      await apiClient.applyMapping(activeCompanyId, batchData.id, apiMapping);
      router.push(`/imports/${batchData.id}/review`);
    } catch (err: unknown) {
      logger.error('Failed to apply column mapping:', err);
      setMappingError(err instanceof Error ? err.message : 'Failed to apply column mapping');
    } finally {
      setMappingSaving(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-12">
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <BackButton variant="link" fallbackUrl="/imports" label="Back to imports" />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-black text-primary">Bulk Ingestion Engine</h1>
              <Badge variant="brand" size="sm">
                Step {currentStep} of 2
              </Badge>
            </div>
            <p className="text-xs text-muted">Upload your spreadsheet and map columns, then review exceptions and post in the Batch Resolution screen.</p>
          </div>
        </div>
      </div>

      {mappingError && currentStep === 2 && (
        <div role="alert" className="p-3 rounded-xl bg-status-danger-subtle border border-status-danger text-xs text-status-danger-text font-medium">
          {mappingError}
        </div>
      )}

      {masterResult && (
        <div className="p-4 rounded-xl bg-status-success-subtle border border-status-success text-xs text-status-success-text flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-semibold">
              {masterResult.masterType === 'PARTIES_MASTER' ? 'Parties Master' : 'Items Master'} Import Complete
            </div>
            <div className="mt-0.5">
              Created{' '}
              <strong>
                {masterResult.masterType === 'PARTIES_MASTER'
                  ? masterResult.createdParties
                  : masterResult.createdItems}
              </strong>{' '}
              of {masterResult.totalParsed} rows ({masterResult.skipped.length} existing skipped).
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              router.push(masterResult.masterType === 'PARTIES_MASTER' ? '/parties' : '/items')
            }
          >
            View {masterResult.masterType === 'PARTIES_MASTER' ? 'Parties' : 'Items'}
          </Button>
        </div>
      )}

      {currentStep === 1 && (
        <Step1Upload
          activeCompanyId={activeCompanyId}
          file={file}
          uploading={uploading}
          uploadError={uploadError}
          importType={importType}
          bankLedgerId={bankLedgerId}
          onImportTypeChange={(t) => {
            setImportType(t);
            setUploadError(null);
          }}
          onBankLedgerChange={setBankLedgerId}
          onFileSelected={handleFileSelected}
          onUpload={handleUpload}
        />
      )}

      {currentStep === 2 && (
        <Step2Mapping
          importType={importType}
          detectedHeaders={detectedHeaders}
          sampleRows={sampleRows}
          mapping={mapping}
          mappingSaving={mappingSaving}
          onMappingChange={(h, f) => setMapping((prev) => ({ ...prev, [h]: f }))}
          onBack={() => {
            setCurrentStep(1);
            setFile(null);
            router.replace('/imports/new');
          }}
          onSaveMapping={handleSaveMapping}
        />
      )}
    </div>
  );
}

export default function NewImportWizardPage() {
  return (
    <Suspense fallback={null}>
      <NewImportWizard />
    </Suspense>
  );
}
