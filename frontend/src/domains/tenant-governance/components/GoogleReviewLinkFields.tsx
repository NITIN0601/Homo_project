import React from "react";
import { Input } from "../../../shared/ui";

interface GoogleReviewLinkFieldsProps {
  reviewUrl: string;
  placeId: string;
  onReviewUrlChange: (value: string) => void;
  onPlaceIdChange: (value: string) => void;
}

export const GoogleReviewLinkFields: React.FC<GoogleReviewLinkFieldsProps> = ({
  reviewUrl,
  placeId,
  onReviewUrlChange,
  onPlaceIdChange,
}) => (
  <div className="space-y-3">
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <Input
        label="Google review link"
        type="url"
        value={reviewUrl}
        onChange={(event) => onReviewUrlChange(event.target.value)}
        placeholder="https://search.google.com/local/writereview?placeid=..."
        helperText="Patients write and submit their own reviews on Google."
      />
      <Input
        label="Google Place ID"
        value={placeId}
        onChange={(event) => onPlaceIdChange(event.target.value)}
        placeholder="Google Business Profile Place ID"
        helperText="Used to identify this clinic's Google Maps location."
      />
    </div>
    <p className="text-xs text-stone-500">
      Portal feedback stays private to the clinic and is never copied to Google.
    </p>
  </div>
);

export default GoogleReviewLinkFields;
