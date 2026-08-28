import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';

/**
 * The printed voucher.
 *
 * Designed for the situation it is actually used in: printed at a hotel desk or
 * shown on a cracked phone screen, in daylight, by someone who does not speak
 * the guide's language. So: the short code is the largest thing on the page,
 * the QR is next, and everything a traveller needs to reach the meeting point
 * is above the fold. Nothing depends on colour — a monochrome hotel printer
 * must produce a usable document.
 */

export interface VoucherDocumentData {
  bookingReference: string;
  shortCode: string;
  /** PNG data URI. Rendered offline, so the PDF has no network dependency. */
  qrDataUri: string;
  experienceTitle: string;
  operatorName: string;
  /** Already formatted in the traveller's locale and the experience's timezone. */
  departureLabel: string;
  meetingPoint: string;
  meetingPointNote?: string;
  pax: number;
  customerName: string;
  emergencyPhone: string;
  locale: 'fr' | 'en';
}

const styles = StyleSheet.create({
  page: { padding: 40, fontSize: 11, fontFamily: 'Helvetica', color: '#1a1a1a' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderBottomWidth: 2,
    borderBottomColor: '#1a1a1a',
    paddingBottom: 12,
    marginBottom: 20,
  },
  brand: { fontSize: 20, fontFamily: 'Helvetica-Bold', letterSpacing: 1 },
  reference: { fontSize: 10, color: '#555' },
  title: { fontSize: 16, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
  operator: { fontSize: 11, color: '#555', marginBottom: 20 },
  codeBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#1a1a1a',
    padding: 16,
    marginBottom: 20,
  },
  codeText: { flexGrow: 1 },
  codeLabel: { fontSize: 9, textTransform: 'uppercase', letterSpacing: 1, color: '#555' },
  // The single largest element on the page: it is what gets read aloud when a
  // scanner will not focus or there is no signal to verify against.
  shortCode: { fontSize: 34, fontFamily: 'Helvetica-Bold', letterSpacing: 4 },
  qr: { width: 110, height: 110 },
  row: { flexDirection: 'row', marginBottom: 10 },
  cell: { flexGrow: 1, flexBasis: 0, paddingRight: 12 },
  label: {
    fontSize: 9,
    textTransform: 'uppercase',
    letterSpacing: 1,
    color: '#555',
    marginBottom: 2,
  },
  value: { fontSize: 12 },
  meeting: { borderLeftWidth: 3, borderLeftColor: '#1a1a1a', paddingLeft: 10, marginBottom: 16 },
  note: { fontSize: 10, color: '#555', marginTop: 3 },
  footer: { marginTop: 'auto', borderTopWidth: 1, borderTopColor: '#ccc', paddingTop: 10 },
  footerText: { fontSize: 9, color: '#555', lineHeight: 1.5 },
});

const copy = {
  fr: {
    voucher: "Bon d'échange",
    codeLabel: 'Code à présenter',
    departure: 'Départ',
    participants: 'Participants',
    holder: 'Au nom de',
    meetingPoint: 'Point de rendez-vous',
    emergency: 'Urgence le jour même',
    advice:
      'Présentez ce bon au guide, imprimé ou sur votre téléphone. Si le QR ne peut pas être scanné, le code à six chiffres suffit. Conservez ce document : il reste valable sans connexion.',
  },
  en: {
    voucher: 'Voucher',
    codeLabel: 'Code to present',
    departure: 'Departure',
    participants: 'Participants',
    holder: 'In the name of',
    meetingPoint: 'Meeting point',
    emergency: 'Same-day emergency',
    advice:
      'Show this voucher to your guide, printed or on your phone. If the QR code cannot be scanned, the six-digit code is enough. Keep this document: it stays valid with no connection.',
  },
} as const;

export function VoucherDocument(data: VoucherDocumentData) {
  const t = copy[data.locale];

  return (
    <Document
      title={`${t.voucher} ${data.bookingReference}`}
      author="Aslivo"
      // Set explicitly so a traveller's PDF reader announces the right language
      // to a screen reader rather than guessing from the viewer's own locale.
      language={data.locale}
    >
      <Page size="A4" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.brand}>ASLIVO</Text>
          <View>
            <Text style={styles.reference}>{t.voucher}</Text>
            <Text style={styles.reference}>{data.bookingReference}</Text>
          </View>
        </View>

        <Text style={styles.title}>{data.experienceTitle}</Text>
        <Text style={styles.operator}>{data.operatorName}</Text>

        <View style={styles.codeBlock}>
          <View style={styles.codeText}>
            <Text style={styles.codeLabel}>{t.codeLabel}</Text>
            <Text style={styles.shortCode}>{data.shortCode}</Text>
          </View>
          <Image style={styles.qr} src={data.qrDataUri} />
        </View>

        <View style={styles.row}>
          <View style={styles.cell}>
            <Text style={styles.label}>{t.departure}</Text>
            <Text style={styles.value}>{data.departureLabel}</Text>
          </View>
          <View style={styles.cell}>
            <Text style={styles.label}>{t.participants}</Text>
            <Text style={styles.value}>{data.pax}</Text>
          </View>
          <View style={styles.cell}>
            <Text style={styles.label}>{t.holder}</Text>
            <Text style={styles.value}>{data.customerName}</Text>
          </View>
        </View>

        <View style={styles.meeting}>
          <Text style={styles.label}>{t.meetingPoint}</Text>
          <Text style={styles.value}>{data.meetingPoint}</Text>
          {data.meetingPointNote ? <Text style={styles.note}>{data.meetingPointNote}</Text> : null}
        </View>

        <View style={styles.row}>
          <View style={styles.cell}>
            <Text style={styles.label}>{t.emergency}</Text>
            <Text style={styles.value}>{data.emergencyPhone}</Text>
          </View>
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerText}>{t.advice}</Text>
        </View>
      </Page>
    </Document>
  );
}
