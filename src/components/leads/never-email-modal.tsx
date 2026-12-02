"use client";

import { Plus } from "lucide-react";
import { ChoiceChips, Field, Input, ModalButton, Select } from "@/components/ui";
import { SUPPRESSION_REASONS } from "@/lib/vocab";
import { ActionForm } from "./action-form";
import { addSuppression } from "./contacted-actions";

/** "Add to the list" on /leads/never-email. */
export function AddNeverEmailButton() {
  return (
    <ModalButton label="Add to the list" title="Never email" description="Reach out will refuse to send to them, and Claude won't add them as a lead." icon={<Plus size={16} aria-hidden />}>
      {() => (
        <ActionForm action={addSuppression} submitLabel="Add" pendingLabel="Adding…" resetOnOk>
          <div className="space-y-4">
            <Field label="Block by">
              <ChoiceChips
                name="kind"
                defaultValue="email"
                options={[
                  { value: "email", label: "Email" },
                  { value: "domain", label: "Website" },
                  { value: "company", label: "Company" },
                ]}
              />
            </Field>
            <Field label="Email, website or company" htmlFor="ne-value">
              <Input id="ne-value" name="value" maxLength={300} required placeholder="name@example.com, example.com or Acme" />
            </Field>
            <Field label="Why" htmlFor="ne-reason">
              <Select id="ne-reason" name="reason" defaultValue="Manual" options={SUPPRESSION_REASONS} />
            </Field>
          </div>
        </ActionForm>
      )}
    </ModalButton>
  );
}
