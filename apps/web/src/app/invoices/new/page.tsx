'use client';

import React, { Suspense } from 'react';
import { LoadingState } from '@platform/ui';
import { InvoiceBuilder } from './invoice-builder';

export default function NewInvoicePage() {
  return (
    <Suspense fallback={<LoadingState rows={6} />}>
      <InvoiceBuilder />
    </Suspense>
  );
}
