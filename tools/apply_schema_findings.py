"""Apply tools/schema_findings.json (traced field meanings) to the editor's schemas.

build_schemas.py calls apply() on each schema it builds, so a rebuild keeps the findings.
Run directly to update the existing files:  python tools/apply_schema_findings.py
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
FINDINGS = HERE / 'schema_findings.json'
SCHEMAS = HERE.parent / 'web' / 'data' / 'schemas'
SHOWN = ('label', 'notes', 'offset', 'size', 'type', 'options', 'ref', 'confidence', 'readOnly')


def apply(schema, findings=None):
    """Update one schema dict in place from the findings for its key; returns it."""
    findings = findings or json.loads(FINDINGS.read_text(encoding='utf-8'))
    entries = findings.get(schema['key'], [])
    fields = {f['key']: (g, f) for g in schema['groups'] for f in g['fields']}
    for e in entries:
        if e.get('new') and e['key'] not in fields:  # once inserted, later runs update it like any field
            group, after = fields[e['after']]
            field = {'key': e['key'], **{k: e[k] for k in SHOWN if k in e}}
            if e.get('group') and e['group'] != group['label']:  # a new group, placed after the 'after' field's group
                named = next((g for g in schema['groups'] if g['label'] == e['group']), None)
                if named is None:
                    named = {'label': e['group'], 'fields': []}
                    schema['groups'].insert(schema['groups'].index(group) + 1, named)
                group = named
            group['fields'].insert(group['fields'].index(after) + 1 if after in group['fields'] else len(group['fields']), field)
            fields[e['key']] = (group, field)
            continue
        if e['key'] not in fields:
            if e.get('drop'):
                continue  # already applied
            raise KeyError(f"{schema['key']}: no field {e['key']}")
        group, field = fields[e['key']]
        if e.get('drop'):
            group['fields'].remove(field)
            continue
        for k in SHOWN:
            if k in e:
                field[k] = e[k]
        if e.get('type') in ('uint', 'int') and 'options' not in e:
            field.pop('options', None)
    return schema


if __name__ == '__main__':
    findings = json.loads(FINDINGS.read_text(encoding='utf-8'))
    for key, entries in findings.items():
        if not isinstance(entries, list):
            continue
        path = SCHEMAS / f'{key}.json'
        schema = apply(json.loads(path.read_text(encoding='utf-8')), findings)
        path.write_text(json.dumps(schema, ensure_ascii=False, indent=1), encoding='utf-8')
        print(key, 'fields', sum(len(g['fields']) for g in schema['groups']))
