"""Renaming a participant specifications."""

from httpx import AsyncClient

from tests.conftest import make_session


async def _rename(client: AsyncClient, session_id: str, old: str, new: str):
    return await client.post(
        f"/api/v1/sessions/{session_id}/rename-participant",
        json={"old_name": old, "new_name": new},
    )


async def _card_ready_to_react_to(client: AsyncClient) -> tuple[str, str]:
    session = await make_session(client, facilitator="Alice")
    card = await client.post(
        f"/api/v1/sessions/{session.id}/cards",
        json={"column": "Went Well", "text": "CI is green", "author_name": "Alice"},
    )
    card_id = card.json()["id"]
    await client.post(
        f"/api/v1/sessions/{session.id}/phase",
        json={"phase": "discussing"},
        headers={"X-Facilitator-Token": session.facilitator_token},
    )
    await client.post(
        f"/api/v1/sessions/{session.id}/cards/{card_id}/publish",
        headers={"X-Participant-Name": "Alice"},
    )
    return session.id, card_id


async def test_renaming_replaces_the_old_name_in_the_participants(client: AsyncClient):
    session = await make_session(client, facilitator="Alice")
    await client.post(f"/api/v1/sessions/{session.id}/join", json={"participant_name": "Bob"})

    response = await _rename(client, session.id, "Bob", "Robert")

    assert response.status_code == 200
    names = [p["name"] for p in response.json()["participants"]]
    assert names == ["Alice", "Robert"]


async def test_renaming_moves_the_participants_cards_votes_and_reactions_to_the_new_name(client: AsyncClient):
    session_id, card_id = await _card_ready_to_react_to(client)
    await client.post(f"/api/v1/sessions/{session_id}/join", json={"participant_name": "Bob"})
    await client.post(
        f"/api/v1/sessions/{session_id}/cards/{card_id}/votes",
        headers={"X-Participant-Name": "Bob"},
    )
    await client.post(
        f"/api/v1/sessions/{session_id}/cards/{card_id}/reactions",
        json={"emoji": "🥓"},
        headers={"X-Participant-Name": "Bob"},
    )

    await _rename(client, session_id, "Bob", "Robert")
    await _rename(client, session_id, "Alice", "Alicia")

    cards = (await client.get(f"/api/v1/sessions/{session_id}")).json()["cards"]
    card = next(c for c in cards if c["id"] == card_id)
    assert card["author_name"] == "Alicia"
    assert [v["participant_name"] for v in card["votes"]] == ["Robert"]
    assert [r["participant_name"] for r in card["reactions"]] == ["Robert"]


async def test_renaming_moves_an_assignee_and_a_note_author(client: AsyncClient):
    session_id, card_id = await _card_ready_to_react_to(client)
    await client.post(f"/api/v1/sessions/{session_id}/join", json={"participant_name": "Bob"})
    await client.patch(
        f"/api/v1/sessions/{session_id}/cards/{card_id}/assignee",
        json={"assignee": "Bob"},
        headers={"X-Participant-Name": "Alice"},
    )
    await client.post(
        f"/api/v1/sessions/{session_id}/notes",
        json={"text": "remember", "author_name": "Bob"},
        headers={"X-Participant-Name": "Bob"},
    )

    await _rename(client, session_id, "Bob", "Robert")

    data = (await client.get(f"/api/v1/sessions/{session_id}")).json()
    assert next(c for c in data["cards"] if c["id"] == card_id)["assignee"] == "Robert"
    assert [n["author_name"] for n in data["notes"]] == ["Robert"]


async def test_renaming_to_a_name_that_is_taken_is_refused(client: AsyncClient):
    session = await make_session(client, facilitator="Alice")
    await client.post(f"/api/v1/sessions/{session.id}/join", json={"participant_name": "Bob"})

    response = await _rename(client, session.id, "Bob", "alice")

    assert response.status_code == 409
    names = [p["name"] for p in (await client.get(f"/api/v1/sessions/{session.id}")).json()["participants"]]
    assert names == ["Alice", "Bob"]


async def test_changing_only_the_letter_case_of_your_own_name_is_allowed(client: AsyncClient):
    session = await make_session(client, facilitator="Alice")

    response = await _rename(client, session.id, "Alice", "ALICE")

    assert response.status_code == 200
    assert [p["name"] for p in response.json()["participants"]] == ["ALICE"]


async def test_renaming_someone_who_never_joined_adds_the_new_name(client: AsyncClient):
    session = await make_session(client, facilitator="Alice")

    response = await _rename(client, session.id, "Ghost", "Casper")

    assert response.status_code == 200
    assert [p["name"] for p in response.json()["participants"]] == ["Alice", "Casper"]


async def test_renaming_in_an_unknown_session_returns_404(client: AsyncClient):
    response = await _rename(client, "no-such", "Bob", "Robert")
    assert response.status_code == 404
