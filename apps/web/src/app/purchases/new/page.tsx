'use client';

import React, { Suspense } from 'react';
import { LoadingState } from '@platform/ui';
import { InvoiceBuilder } from '../../invoices/new/invoice-builder';

export default function NewPurchasePage() {
  return (
    <Suspense fallback={<LoadingState rows={6} />}>
      <InvoiceBuilder defaultDirection="PURCHASE" />
    </Suspense>
  );
}
