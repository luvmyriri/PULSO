"""Converge legacy chat ownership drift without rewriting conversation history.

The canonical schema at head 31 already supports resident/official ownership.
Some older installations retained a resident-only FK and nullable owner_type.
Do not infer an account type from an overlapping numeric account ID.
"""
from alembic import op
import sqlalchemy as sa

revision = '32d6e7f8a9b0'
down_revision = '31c5d6e7f8a9'
branch_labels = None
depends_on = None


def upgrade():
    connection = op.get_bind()
    connection.execute(sa.text("SET LOCAL lock_timeout = '10s'"))
    connection.execute(sa.text('LOCK TABLE chat_conversations IN ACCESS EXCLUSIVE MODE'))
    inspector = sa.inspect(connection)
    columns = {column['name']: column for column in inspector.get_columns('chat_conversations')}
    if 'owner_type' not in columns or 'user_id' not in columns:
        raise RuntimeError('Chat ownership columns are missing. Review the schema before repair.')
    unresolved = connection.execute(sa.text("""
        SELECT count(*) FROM chat_conversations
        WHERE owner_type IS NULL OR owner_type NOT IN ('resident', 'official')
           OR user_id IS NULL
    """)).scalar_one()
    if unresolved:
        raise RuntimeError(
            'Chat ownership repair requires an explicit review of untyped or invalid owners. '
            'No conversation ownership has been inferred or changed.'
        )
    resident_keys = []
    for key in inspector.get_foreign_keys('chat_conversations'):
        if 'user_id' not in key['constrained_columns']:
            continue
        if (key['constrained_columns'] == ['user_id'] and key['referred_table'] == 'residents'
                and key['referred_columns'] == ['id'] and key.get('referred_schema') in (None, 'public')):
            resident_keys.append(key['name'])
        else:
            raise RuntimeError('Unexpected chat owner foreign key. Review it before repair.')

    # Preserve every ID, title, message and already explicit account type.
    for name in resident_keys:
        op.drop_constraint(name, 'chat_conversations', type_='foreignkey')
    op.alter_column('chat_conversations', 'owner_type', existing_type=sa.String(16),
                    nullable=False, server_default='resident')
    checks = {row['name'] for row in inspector.get_check_constraints('chat_conversations')}
    if 'ck_chat_conversations_owner_type' in checks:
        op.drop_constraint('ck_chat_conversations_owner_type', 'chat_conversations', type_='check')
    op.create_check_constraint('ck_chat_conversations_owner_type', 'chat_conversations',
                               "owner_type IN ('resident', 'official')")
    owner_index = next((row for row in inspector.get_indexes('chat_conversations')
                        if row['name'] == 'ix_chat_conversations_owner'), None)
    if owner_index and (owner_index['column_names'] != ['owner_type', 'user_id'] or owner_index['unique']):
        op.drop_index('ix_chat_conversations_owner', table_name='chat_conversations')
        owner_index = None
    if not owner_index:
        op.create_index('ix_chat_conversations_owner', 'chat_conversations', ['owner_type', 'user_id'])


def downgrade():
    # Head 31's intended schema is already canonical. Keep the repaired schema
    # and history rather than restoring a known broken resident-only FK.
    pass
