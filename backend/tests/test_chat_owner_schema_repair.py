"""Transactional synthetic drift; never changes the configured application DB."""
import importlib.util
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
import pytest
from sqlalchemy import inspect, text

import models


@pytest.fixture
def repair_case(clean_postgis, monkeypatch):
    db = clean_postgis()
    path = Path(__file__).resolve().parents[1] / 'alembic/versions/32d6e7f8a9b0_repair_chat_owner_schema.py'
    spec = importlib.util.spec_from_file_location('chat_owner_schema_repair', path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    monkeypatch.setattr(migration, 'op', Operations(MigrationContext.configure(db.connection())))
    try:
        yield db, migration
    finally:
        db.rollback()
        db.close()


def snapshot(db):
    return {table: [dict(row._mapping) for row in db.execute(text(f'SELECT * FROM {table} ORDER BY id'))]
            for table in ('chat_conversations', 'chat_messages')}


def seed(db):
    db.add(models.Resident(id=901, full_name='SAMPLE resident', email='resident@example.test'))
    db.flush()
    chat = models.ChatConversation(user_id=901, owner_type='resident', title='SAMPLE preserved history')
    db.add(chat)
    db.flush()
    db.add(models.ChatMessage(conversation_id=chat.id, role='user', content='SAMPLE private message'))
    db.flush()


def make_drift(db):
    db.execute(text('ALTER TABLE chat_conversations DROP CONSTRAINT ck_chat_conversations_owner_type'))
    db.execute(text('DROP INDEX ix_chat_conversations_owner'))
    db.execute(text('ALTER TABLE chat_conversations ALTER COLUMN owner_type DROP NOT NULL'))
    db.execute(text('ALTER TABLE chat_conversations ALTER COLUMN owner_type DROP DEFAULT'))
    # Also cover deployments whose FK name differs from the historical migration.
    db.execute(text('ALTER TABLE chat_conversations ADD CONSTRAINT legacy_resident_chat_owner '
                    'FOREIGN KEY (user_id) REFERENCES residents(id)'))


def assert_canonical(db):
    schema = inspect(db.connection())
    owner = next(row for row in schema.get_columns('chat_conversations') if row['name'] == 'owner_type')
    assert owner['nullable'] is False and 'resident' in owner['default']
    assert not any('user_id' in row['constrained_columns'] for row in schema.get_foreign_keys('chat_conversations'))
    assert any(row['name'] == 'ck_chat_conversations_owner_type' for row in schema.get_check_constraints('chat_conversations'))
    assert any(row['column_names'] == ['owner_type', 'user_id'] and not row['unique']
               for row in schema.get_indexes('chat_conversations'))


def test_canonical_schema_and_history_survive_upgrade_and_compatible_downgrade(repair_case):
    db, migration = repair_case
    seed(db)
    original = snapshot(db)
    migration.upgrade()
    migration.downgrade()
    assert_canonical(db)
    assert snapshot(db) == original


def test_legacy_resident_fk_is_repaired_without_reassigning_existing_history(repair_case):
    db, migration = repair_case
    seed(db)
    make_drift(db)
    original = snapshot(db)
    migration.upgrade()
    assert_canonical(db)
    assert snapshot(db) == original
    # This account ID has no resident counterpart: the former FK rejected it.
    db.add(models.Official(id=902, full_name='SAMPLE official', email='official@example.test', role='dispatcher'))
    db.flush()
    db.add(models.ChatConversation(user_id=902, owner_type='official', title='SAMPLE staff history'))
    db.flush()
    assert db.query(models.ChatConversation).filter_by(user_id=902, owner_type='official').count() == 1


@pytest.mark.parametrize('owner_type', [None, 'unknown'])
def test_ambiguous_history_is_not_silently_reassigned_or_deleted(repair_case, owner_type):
    db, migration = repair_case
    seed(db)
    make_drift(db)
    # Numeric collision cannot establish who owned an untyped conversation.
    db.add(models.Official(id=901, full_name='SAMPLE official', email='official@example.test', role='dispatcher'))
    db.flush()
    db.execute(text('UPDATE chat_conversations SET owner_type=:owner'), {'owner': owner_type})
    original = snapshot(db)
    with pytest.raises(RuntimeError, match='explicit review'):
        migration.upgrade()
    assert snapshot(db) == original
    assert any(row['name'] == 'legacy_resident_chat_owner'
               for row in inspect(db.connection()).get_foreign_keys('chat_conversations'))
