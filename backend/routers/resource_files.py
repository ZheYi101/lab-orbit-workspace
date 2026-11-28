import unicodedata
from datetime import datetime, timezone
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import CheckConstraint, Column, ForeignKey, Index, Integer, LargeBinary, String, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth import get_current_user
from ..database import Base, get_db
from .files import MAX_BYTES


class ResourceEntry(Base):
    __tablename__ = "resource_entries"

    id = Column(Integer, primary_key=True)
    parent_id = Column(Integer, ForeignKey("resource_entries.id"), index=True)
    kind = Column(String, nullable=False)
    name = Column(String, nullable=False)
    size = Column(Integer, nullable=False)
    content = Column(LargeBinary)
    created_at = Column(String, nullable=False)

    __table_args__ = (
        CheckConstraint("kind IN ('folder', 'file')"),
        Index("uq_resource_entry_sibling", func.coalesce(parent_id, 0), name, unique=True),
    )


class FolderInput(BaseModel):
    name: str
    parent_id: int | None = Field(default=None, gt=0)


class ResourceEntryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    parent_id: int | None
    kind: Literal["folder", "file"]
    name: str
    size: int
    created_at: str


class FolderCrumb(BaseModel):
    id: int
    name: str


class ResourceListing(BaseModel):
    items: list[ResourceEntryOut]
    breadcrumb: list[FolderCrumb]


router = APIRouter(
    prefix="/api/resources/files",
    tags=["Resource files"],
    dependencies=[Depends(get_current_user)],
)


def clean_name(value: str) -> str:
    name = unicodedata.normalize("NFC", value.strip())
    try:
        length = len(name.encode("utf-8"))
    except UnicodeError as exc:
        raise HTTPException(400, "名称编码无效") from exc
    if (
        not length or length > 255 or name in {".", ".."}
        or any(char in name for char in ("/", "\\"))
        or any(ord(char) < 32 or ord(char) == 127 for char in name)
    ):
        raise HTTPException(400, "请输入有效的文件或文件夹名称")
    return name


def folder(db: Session, folder_id: int):
    item = db.query(ResourceEntry.id, ResourceEntry.parent_id, ResourceEntry.name).filter_by(
        id=folder_id, kind="folder"
    ).first()
    if item is None:
        raise HTTPException(404, "文件夹不存在")
    return item


def save_entry(
    db: Session, parent_id: int | None, kind: str, name: str, content: bytes | None = None
) -> ResourceEntryOut:
    if parent_id is not None:
        folder(db, parent_id)
    item = ResourceEntry(
        parent_id=parent_id,
        kind=kind,
        name=clean_name(name),
        size=len(content) if content is not None else 0,
        content=content,
        created_at=datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    )
    db.add(item)
    try:
        db.flush()
        result = ResourceEntryOut.model_validate(item)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "该文件夹中已有同名项目") from exc
    return result


@router.get("", response_model=ResourceListing)
def list_files(parent_id: int | None = Query(default=None, gt=0), db: Session = Depends(get_db)):
    breadcrumb = []
    ancestor_id = parent_id
    while ancestor_id is not None:
        item = folder(db, ancestor_id)
        breadcrumb.append(FolderCrumb(id=item.id, name=item.name))
        ancestor_id = item.parent_id

    entries = db.query(
        ResourceEntry.id, ResourceEntry.parent_id, ResourceEntry.kind, ResourceEntry.name,
        ResourceEntry.size, ResourceEntry.created_at,
    ).filter_by(parent_id=parent_id).order_by(
        ResourceEntry.kind.desc(), ResourceEntry.name, ResourceEntry.id,
    ).all()
    return ResourceListing(
        items=[ResourceEntryOut.model_validate(entry) for entry in entries],
        breadcrumb=breadcrumb[::-1],
    )


@router.post("/folders", response_model=ResourceEntryOut, status_code=201)
def create_folder(body: FolderInput, db: Session = Depends(get_db)):
    return save_entry(db, body.parent_id, "folder", body.name)


@router.post("/upload", response_model=ResourceEntryOut, status_code=201)
def upload_file(
    file: UploadFile = File(...),
    parent_id: int | None = Form(default=None, gt=0),
    db: Session = Depends(get_db),
):
    content = file.file.read(MAX_BYTES + 1)
    if not content or len(content) > MAX_BYTES:
        raise HTTPException(400, "文件不能为空且不得超过 15 MiB")
    return save_entry(db, parent_id, "file", file.filename or "", content)


@router.get("/{file_id}/download")
def download_file(file_id: int, db: Session = Depends(get_db)):
    item = db.query(ResourceEntry.name, ResourceEntry.content).filter_by(id=file_id, kind="file").first()
    if item is None:
        raise HTTPException(404, "文件不存在")
    return Response(item.content, media_type="application/octet-stream", headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(item.name, safe='')}",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
    })
