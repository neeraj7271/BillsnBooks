export function getDocumentTemplateLabels(documentType?: string, isCompanyGstRegistered = true) {
  switch (documentType) {
    case 'PROFORMA_INVOICE':
      return {
        title: 'Proforma Invoice',
        badge: 'PROFORMA INVOICE',
        subtitle: '(Estimate / Proforma — Not a Tax Invoice)',
        compactTag: '• Proforma Estimate',
        partyLabel: 'Billed To (Customer):',
        numberLabel: 'PROFORMA NUMBER',
      };
    case 'DELIVERY_CHALLAN':
      return {
        title: 'Delivery Challan',
        badge: 'DELIVERY CHALLAN',
        subtitle: '(Issued under Rule 55 of the CGST Rules, 2017)',
        compactTag: '• Rule 55 Challan',
        partyLabel: 'Consignee / Billed To:',
        numberLabel: 'CHALLAN NUMBER',
      };
    case 'PURCHASE_INVOICE':
      return {
        title: 'Purchase Bill',
        badge: 'PURCHASE BILL',
        subtitle: '(Vendor Tax Invoice — Input Tax Credit Record)',
        compactTag: '• Input GST / ITC',
        partyLabel: 'Vendor / Supplier:',
        numberLabel: 'BILL NUMBER',
      };
    case 'PURCHASE_ORDER':
      return {
        title: 'Purchase Order',
        badge: 'PURCHASE ORDER',
        subtitle: '(Procurement Order — Non-Posting Document)',
        compactTag: '• Procurement PO',
        partyLabel: 'Vendor / Supplier:',
        numberLabel: 'PO NUMBER',
      };
    case 'CREDIT_NOTE':
      return {
        title: 'Credit Note',
        badge: 'CREDIT NOTE',
        subtitle: '(Issued under Section 34 of the CGST Act, 2017 — Sales Return / Adjustment)',
        compactTag: '• Section 34 Credit Note',
        partyLabel: 'Billed To (Customer):',
        numberLabel: 'CREDIT NOTE #',
      };
    case 'DEBIT_NOTE':
      return {
        title: 'Debit Note',
        badge: 'DEBIT NOTE',
        subtitle: '(Issued under Section 34 of the CGST Act, 2017 — Purchase Return / Adjustment)',
        compactTag: '• Section 34 Debit Note',
        partyLabel: 'Vendor / Supplier:',
        numberLabel: 'DEBIT NOTE #',
      };
    default:
      return {
        title: isCompanyGstRegistered ? 'Tax Invoice' : 'Invoice',
        badge: isCompanyGstRegistered ? 'TAX INVOICE' : 'INVOICE',
        subtitle: isCompanyGstRegistered
          ? '(Issued under Rule 46 of the CGST Rules, 2017 — Original for Recipient)'
          : '(Commercial Invoice — Original for Recipient)',
        compactTag: isCompanyGstRegistered ? '• Rule 46 Compliant' : '• Commercial Invoice',
        partyLabel: 'Billed To (Customer):',
        numberLabel: 'INVOICE NUMBER',
      };
  }
}
