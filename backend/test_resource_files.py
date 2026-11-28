from urllib.parse import unquote

from fastapi.testclient import TestClient

from backend.auth import create_access_token
from backend.database import SessionLocal
from backend.main import app
from backend.models import User


ROOT = "/api/resources/files"


def auth_headers(role):
    with SessionLocal() as db:
        user = db.query(User).filter_by(role=role).first()
        token = create_access_token({"sub": user.id, "ver": user.token_version})
    return {"Authorization": "Bearer " + token}


def test_resource_tree_upload_and_download():
    client = TestClient(app)
    admin = auth_headers("admin")
    student = auth_headers("student")

    assert client.get(ROOT).status_code == 401
    assert client.post(f"{ROOT}/folders", json={"name": "CAD"}).status_code == 401
    assert client.post(f"{ROOT}/upload", files={"file": ("private.bin", b"data")}).status_code == 401

    folder = client.post(f"{ROOT}/folders", headers=admin, json={"name": "CAD 验证"})
    assert folder.status_code == 201
    folder_id = folder.json()["id"]
    assert folder.json()["parent_id"] is None
    assert client.post(f"{ROOT}/folders", headers=student, json={"name": " CAD 验证 "}).status_code == 409

    child = client.post(
        f"{ROOT}/folders", headers=student, json={"name": "R07", "parent_id": folder_id}
    )
    assert child.status_code == 201
    child_id = child.json()["id"]
    content = b"PK\x00\x9f\x80"
    payload = {"file": ("滑槽盒 v1.3mf", content, "application/octet-stream")}
    upload = client.post(f"{ROOT}/upload", headers=student, data={"parent_id": child_id}, files=payload)
    assert upload.status_code == 201
    file = upload.json()
    assert file["name"] == "滑槽盒 v1.3mf"
    assert file["size"] == len(content)
    assert file["kind"] == "file"
    assert client.post(f"{ROOT}/upload", headers=admin, data={"parent_id": child_id}, files=payload).status_code == 409

    listing = client.get(ROOT, headers=admin, params={"parent_id": child_id})
    assert listing.json() == {
        "items": [file],
        "breadcrumb": [{"id": folder_id, "name": "CAD 验证"}, {"id": child_id, "name": "R07"}],
    }
    assert client.get(ROOT, headers=admin, params={"parent_id": file["id"]}).status_code == 404
    assert client.post(f"{ROOT}/folders", headers=admin, json={"name": "../bad"}).status_code == 400
    assert client.post(
        f"{ROOT}/folders", headers=admin, json={"name": "无效的父节点", "parent_id": file["id"]}
    ).status_code == 404

    download_url = f"{ROOT}/{file['id']}/download"
    assert client.get(download_url).status_code == 401
    download = client.get(download_url, headers=admin)
    assert download.status_code == 200
    assert download.content == content
    assert unquote(download.headers["Content-Disposition"]) == "attachment; filename*=UTF-8''滑槽盒 v1.3mf"
    assert download.headers["Cache-Control"] == "private, no-store"
    assert client.get(f"{ROOT}/{folder_id}/download", headers=admin).status_code == 404
