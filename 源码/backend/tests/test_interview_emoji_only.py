import pytest
from pydantic import ValidationError

from api.routes import InterviewAnswerReq, is_emoji_only


@pytest.mark.parametrize("text,expected", [
    ("😊", True), ("👨‍👩‍👧‍👦", True), ("🇨🇳", True), ("👍🏻 ❤️", True), ("1️⃣", True), ("#⃣", True), ("1", False), ("12岁", False),
    ("好😊", False), ("……", False), ("かな", False), ("  ", False),
])
def test_is_emoji_only(text, expected):
    assert is_emoji_only(text) is expected


def test_interview_answer_rejects_emoji_only():
    with pytest.raises(ValidationError):
        InterviewAnswerReq(session_id="s", answer="😊😊")
    assert InterviewAnswerReq(session_id="s", answer="想她了😊").answer == "想她了😊"
