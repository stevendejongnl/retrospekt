"""Feedback domain model."""

from datetime import UTC, datetime
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, Field, field_validator

FeedbackStatus = Literal["new", "ignored", "fixed"]


class Feedback(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    rating: int | None = None  # 1–5; None = a comment without a rating
    comment: str = ""
    session_id: str | None = None
    participant_name: str | None = None
    app_version: str = ""
    status: FeedbackStatus = "new"
    fixed_in_version: str | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))

    @field_validator("created_at", mode="before")
    @classmethod
    def ensure_utc(cls, v: datetime) -> datetime:
        if isinstance(v, datetime) and v.tzinfo is None:
            return v.replace(tzinfo=UTC)
        return v
