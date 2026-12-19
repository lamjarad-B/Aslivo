import type { TravellerLocale } from '@aslivo/seo';
import { homeCopy } from '@/lib/home-copy';
import { messages } from '@/lib/site';
import { Icon } from './icon';

export function Guarantees({ locale }: { locale: TravellerLocale }) {
  const copy = homeCopy[locale];
  const benefits = [
    ['verified', copy.verified, copy.verification],
    ['price', copy.finalPrice, copy.included],
    ['cancel', copy.cancel, copy.deadline],
    ['ticket', copy.guest, copy.voucher],
  ] as const;
  return (
    <section className="benefits" aria-label={messages[locale]['uspTitle']}>
      <div className="wrap benefitsInner">
        {benefits.map(([icon, title, detail]) => (
          <div key={icon}>
            <Icon name={icon} size={28} />
            <span>
              <b>
                {icon === 'cancel' ? (
                  <>
                    <span className="longCancel">{title}</span>
                    <span className="shortCancel">{copy.terms}</span>
                  </>
                ) : (
                  title
                )}
              </b>
              <small>{detail}</small>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
