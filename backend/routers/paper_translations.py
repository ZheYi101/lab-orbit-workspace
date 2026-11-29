from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import Column, ForeignKey, Integer, Text
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session, deferred

from ..auth import get_current_user
from ..database import Base, get_db
from ..models import ArxivPaper, User
from ..schemas import ArxivPaperOut
from ..services.recommendation_access import can_view

router = APIRouter()


class PaperTranslation(Base):
    __tablename__ = 'paper_translations'
    paper_id = Column(Integer, ForeignKey('arxiv_papers.id', ondelete='CASCADE'), primary_key=True)
    title_zh = Column(Text, nullable=False, default='')
    abstract_zh = Column(Text, nullable=False, default='')
    body_zh = deferred(Column(Text, nullable=False, default=''))


class TranslatedPaperOut(ArxivPaperOut):
    title_zh: str = ''
    abstract_zh: str = ''


class SummaryTranslation(BaseModel):
    title_zh: str = Field(max_length=4000)
    abstract_zh: str = Field(max_length=64000)


class BodyTranslation(BaseModel):
    body_zh: str = Field(min_length=1, max_length=400000)


def visible_paper(paper_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    paper = db.get(ArxivPaper, paper_id)
    if not paper or not can_view(paper, user.id):
        raise HTTPException(404, '未找到该文献')
    return paper


def store(db, paper_id, values, empty_column, overwrite=False):
    if not any(v.strip() for v in values.values()):
        raise HTTPException(422, '译文不能为空')
    statement = insert(PaperTranslation).values(paper_id=paper_id, **values)
    result = db.execute(statement.on_conflict_do_update(
        index_elements=['paper_id'], set_=values, where=None if overwrite else empty_column == ''
    ))
    if not result.rowcount:
        raise HTTPException(409, '已有成员保存了译文，请重新打开阅读')
    db.commit()
    return {'ok': True}


@router.post('/{paper_id}/translate')
def save_summary(data: SummaryTranslation, paper=Depends(visible_paper),
                 user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return store(db, paper.id, data.model_dump(), PaperTranslation.title_zh, user.role == 'admin')


@router.get('/{paper_id}/translation-body')
def read_body(paper=Depends(visible_paper), db: Session = Depends(get_db)):
    return {'body_zh': db.query(PaperTranslation.body_zh).filter_by(paper_id=paper.id).scalar() or ''}


@router.post('/{paper_id}/translation-body')
def save_body(data: BodyTranslation, paper=Depends(visible_paper), db: Session = Depends(get_db)):
    return store(db, paper.id, {'body_zh': data.body_zh.strip()}, PaperTranslation.body_zh)
