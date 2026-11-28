from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class PatientFeedbackCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    rating: int = Field(ge=1, le=5)
    topic: str = Field(min_length=1, max_length=120)
    comments: str = Field(default="", max_length=5000)
    recovery_status: str | None = Field(default=None, alias="recoveryStatus", max_length=120)


class FeedbackStatusUpdate(BaseModel):
    status: Literal["approved", "hidden"]
