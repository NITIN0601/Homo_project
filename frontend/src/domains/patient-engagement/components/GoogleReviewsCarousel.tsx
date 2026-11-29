import React, { useState } from "react";
import type { GoogleReview } from "../api/googleReviewsService";

export const ReviewsCarousel: React.FC<{
  label: string;
  count: number;
  renderReview: (index: number) => React.ReactNode;
}> = ({ label, count, renderReview }) => {
  const [index, setIndex] = useState(0);
  const currentIndex = Math.min(index, count - 1);

  return (
    <section aria-label={label} aria-roledescription="carousel" className="space-y-4">
      <div aria-live="polite" aria-atomic="true">
        {renderReview(currentIndex)}
      </div>
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setIndex((currentIndex - 1 + count) % count)}
          disabled={count < 2}
          className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-semibold text-stone-800 disabled:opacity-40"
          aria-label="Previous review"
        >
          Previous
        </button>
        <span className="text-sm text-stone-600">Review {currentIndex + 1} of {count}</span>
        <button
          type="button"
          onClick={() => setIndex((currentIndex + 1) % count)}
          disabled={count < 2}
          className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-semibold text-stone-800 disabled:opacity-40"
          aria-label="Next review"
        >
          Next
        </button>
      </div>
    </section>
  );
};

export const GoogleReviewsCarousel: React.FC<{ reviews: GoogleReview[] }> = ({ reviews }) => {
  const [ratingFilter, setRatingFilter] = useState("all");
  const filteredReviews = ratingFilter === "all"
    ? reviews
    : reviews.filter((review) => review.rating === Number(ratingFilter));

  if (reviews.length === 0) {
    return <p>No reviews are available from Google Maps.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <label htmlFor="google-review-rating-filter" className="block text-sm font-semibold text-stone-800">
            Filter available reviews by rating
          </label>
          <p className="mt-1 text-xs text-stone-600">Only the reviews returned by Google are filtered.</p>
        </div>
        <select
          id="google-review-rating-filter"
          value={ratingFilter}
          onChange={(event) => setRatingFilter(event.target.value)}
          className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
        >
          <option value="all">All ratings</option>
          {[5, 4, 3, 2, 1].map((rating) => (
            <option key={rating} value={rating}>{rating} {rating === 1 ? "star" : "stars"}</option>
          ))}
        </select>
      </div>
      {filteredReviews.length === 0 ? (
        <p role="status" className="rounded-xl border border-stone-200 p-4 text-sm text-stone-600">
          No available reviews match this rating.
        </p>
      ) : (
        <ReviewsCarousel
          key={ratingFilter}
          label="Google reviews carousel"
          count={filteredReviews.length}
          renderReview={(currentIndex) => {
            const review = filteredReviews[currentIndex];
            const translated = review.text?.languageCode && review.originalText?.languageCode &&
              review.text.languageCode !== review.originalText.languageCode;
            return (
              <article aria-label={`Review ${currentIndex + 1} of ${filteredReviews.length}`} className="space-y-2 rounded-xl border border-stone-200 p-4">
                <div className="flex items-center gap-3">
                  {review.authorAttribution.photoUri && (
                    <img src={review.authorAttribution.photoUri} alt="" className="h-10 w-10 rounded-full" referrerPolicy="no-referrer" />
                  )}
                  <div>
                    {review.authorAttribution.uri ? (
                      <a href={review.authorAttribution.uri} target="_blank" rel="noopener noreferrer" className="font-semibold text-blue-700 underline">
                        {review.authorAttribution.displayName}
                      </a>
                    ) : <span className="font-semibold">{review.authorAttribution.displayName}</span>}
                    {review.relativePublishTimeDescription && <p className="text-xs text-stone-600">{review.relativePublishTimeDescription}</p>}
                  </div>
                </div>
                <p aria-label={`${review.rating} out of 5 stars`}>{"★".repeat(Math.round(review.rating))} ({review.rating}/5)</p>
                {review.text && <p className="whitespace-pre-wrap text-sm">{review.text.text}</p>}
                {translated && <p className="text-xs text-stone-600">Translated by Google. The original is available on Google Maps.</p>}
                {review.visitDate && (
                  <p className="text-xs text-stone-600">Visited: {review.visitDate.month}/{review.visitDate.year}</p>
                )}
                <a href={review.googleMapsUri} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-700 underline">
                  View this review on Google Maps
                </a>
              </article>
            );
          }}
        />
      )}
    </div>
  );
};
