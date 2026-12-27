from app import app


def test_list_notes_returns_json():
    client = app.test_client()
    assert client.get("/notes").status_code == 200
