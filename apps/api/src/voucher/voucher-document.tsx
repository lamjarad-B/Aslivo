import { Document, Image, Page, Path, StyleSheet, Svg, Text, View } from '@react-pdf/renderer';
import { ENCRE, MARK } from '@aslivo/brand';

/**
 * The printed voucher.
 *
 * The charter's épreuve de référence: the whole visual system is derived
 * backwards from this page, printed in black on ordinary paper at a riad's
 * reception desk and scanned in full sun. Anything that does not survive that
 * test does not enter the system, which is why there is no gradient, no shadow
 * and no transparency anywhere in the charter — they collapse into a grey wash
 * on a laser printer and take the exchange code with them.
 *
 * Designed for the situation it is actually used in: printed at a hotel desk or
 * shown on a cracked phone screen, in daylight, by someone who does not speak
 * the guide's language. So: the short code is the largest thing on the page,
 * the QR is next, and everything a traveller needs to reach the meeting point
 * is above the fold. Nothing depends on colour — a monochrome hotel printer
 * must produce a usable document.
 *
 * The type is Helvetica rather than the charter's Spectral and Archivo, and
 * that is a constraint rather than a choice: @react-pdf embeds TrueType, and
 * @fontsource publishes woff2 and woff only. Registering the real faces means
 * adding licensed .ttf files to the repository — worth doing, and a decision
 * with a licence attached rather than something to slip in here. Helvetica is a
 * PDF core font, so until then the voucher needs no embedded face at all and
 * renders identically in every reader, which on this page is worth more than
 * the face is.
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

/*
 * The sign at 13 points.
 *
 * A solid silhouette with no outline and no interior detail, which is the
 * charter's test for it: legible this small at the top of a voucher and on a
 * bad photocopy alike. Only the height is given and the width follows from the
 * geometry, so the 1.43 proportion cannot be stretched by a layout change.
 */
const MARK_HEIGHT = 13;
const MARK_WIDTH = (MARK_HEIGHT / MARK.height) * MARK.width;

const styles = StyleSheet.create({
  page: { padding: 40, fontSize: 11, fontFamily: 'Helvetica', color: ENCRE },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderBottomWidth: 2,
    borderBottomColor: ENCRE,
    paddingBottom: 12,
    marginBottom: 20,
  },
  brandLockup: { flexDirection: 'row', alignItems: 'center' },
  // 0.28 em at 15 pt, the charter's tracking, which is what makes an invented
  // name read as a mark rather than as a word.
  brand: { fontSize: 15, fontFamily: 'Helvetica-Bold', letterSpacing: 4.2, marginLeft: 6 },
  reference: { fontSize: 10, color: '#555' },
  title: { fontSize: 16, fontFamily: 'Helvetica-Bold', marginBottom: 4 },
  operator: { fontSize: 11, color: '#555', marginBottom: 20 },
  /*
   * The dashed rule is the charter's one permitted ornament, and it is not
   * decoration: it says where to fold or tear. A receptionist hands the guest
   * the top half and keeps the code, or the guest folds the page to the size of
   * a pocket. Above it, what the traveller reads; below it, what the guide
   * scans.
   */
  detach: {
    borderTopWidth: 1,
    borderTopColor: '#8a8a8a',
    borderTopStyle: 'dashed',
    marginBottom: 16,
  },
  codeBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: ENCRE,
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
  meeting: { borderLeftWidth: 3, borderLeftColor: ENCRE, paddingLeft: 10, marginBottom: 16 },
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
          <View style={styles.brandLockup}>
            <Svg width={MARK_WIDTH} height={MARK_HEIGHT} viewBox={MARK.viewBox}>
              <Path d={MARK.path} fill={ENCRE} />
            </Svg>
            <Text style={styles.brand}>ASLIVO</Text>
          </View>
          <View>
            <Text style={styles.reference}>{t.voucher}</Text>
            <Text style={styles.reference}>{data.bookingReference}</Text>
          </View>
        </View>

        <Text style={styles.title}>{data.experienceTitle}</Text>
        <Text style={styles.operator}>{data.operatorName}</Text>

        <View style={styles.detach} />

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
