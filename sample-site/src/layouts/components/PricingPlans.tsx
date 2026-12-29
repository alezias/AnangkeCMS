import { useState } from "react";

export interface Plan {
  title: string;
  subtitle?: string;
  price: number;
  price_yearly?: number;
  type: string;
  recommended?: boolean;
  features: string[];
  button: { label: string; link: string };
}

/** The words of the billing switch, and the unit shown after a yearly price. */
export interface BillingLabels {
  monthly: string;
  yearly: string;
  year: string;
}

// Pricing cards with a monthly/yearly switch. Hydrated on the client
// (`client:visible`), so the switch works without a page reload. Plans without
// a `price_yearly` keep their monthly price in both modes. `mark`, given in a
// preview build only, names the list of plans, so that a click on a price opens
// the field of the price that is shown.
export default function PricingPlans({
  plans,
  labels,
  mark,
}: {
  plans: Plan[];
  labels: BillingLabels;
  mark?: string;
}) {
  const [yearly, setYearly] = useState(false);

  return (
    <div>
      <div
        className="pricing-toggle mt-6 flex justify-center gap-2"
        role="group"
        aria-label="Billing period"
      >
        <button
          type="button"
          className={`btn ${yearly ? "btn-outline-primary" : "btn-primary"}`}
          aria-pressed={!yearly}
          onClick={() => setYearly(false)}
        >
          {labels.monthly}
        </button>
        <button
          type="button"
          className={`btn ${yearly ? "btn-primary" : "btn-outline-primary"}`}
          aria-pressed={yearly}
          onClick={() => setYearly(true)}
        >
          {labels.yearly}
        </button>
      </div>
      <div className="section row -mt-10 justify-center md:mt-0">
        {plans.map((plan, index) => {
          const showYearly = yearly && plan.price_yearly !== undefined;
          return (
            <div
              key={plan.title}
              className={`col-12 md:col-4 ${
                !plan.recommended ? "lg:px-0" : "col-recommended"
              }`}
            >
              <div className="card text-center">
                <h4>{plan.title}</h4>
                <div className="mt-5">
                  <span
                    className="text-5xl text-text-dark"
                    data-cms={
                      mark &&
                      `${mark}[${index}].${showYearly ? "price_yearly" : "price"}`
                    }
                  >
                    ${showYearly ? plan.price_yearly : plan.price}
                  </span>
                  <span>/ {showYearly ? labels.year : plan.type}</span>
                </div>
                <h6 className="mt-2 font-normal text-text">{plan.subtitle}</h6>
                <ul className="mt-5">
                  {plan.features.map((feature) => (
                    <li key={feature} className="mb-[10px] leading-5">
                      {feature}
                    </li>
                  ))}
                </ul>
                <a
                  className={`btn mt-5 ${
                    plan.recommended ? "btn-primary" : "btn-outline-primary"
                  }`}
                  href={plan.button.link}
                >
                  {plan.button.label}
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
