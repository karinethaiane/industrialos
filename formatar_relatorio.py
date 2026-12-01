from openpyxl import load_workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.formatting.rule import CellIsRule
from openpyxl.chart import BarChart, Reference
from openpyxl.chart.label import DataLabelList
from openpyxl.worksheet.properties import PageSetupProperties
from openpyxl.utils import get_column_letter
import math
import sys

"""
Formata o relatorio de alocacao de horas (layout corporativo).

Uso:
  python formatar_relatorio.py relatorio_bruto.xlsx relatorio_formatado.xlsx

Entrada esperada na 1a aba:
  Gerencia | Colaborador | Funcao | Planejado (h) | Alocado (h) | % Alocado | Situacao | S1..Sn | Nota
"""

SRC, OUT = sys.argv[1], sys.argv[2]

NAVY = '1F3864'
BLUE = '2F5597'
GRAY = '595959'
LINE = 'D9DEE7'
ZEBRA = 'F4F6FA'
CARD = 'EEF2F8'
F = 'Arial'

thin = Side(style='thin', color=LINE)
box = Border(left=thin, right=thin, top=thin, bottom=thin)


def norm(v):
    return str(v or '').strip().lower()


def find_col(headers, name):
    for i, h in enumerate(headers, start=1):
        if norm(h) == norm(name):
            return i
    return None


wb = load_workbook(SRC)
ws = wb.worksheets[0]
last = ws.max_row
last_col = ws.max_column
SN = "'" + ws.title + "'"
REF = ws.title.replace('Alocacao', '').replace('Alocação', '').strip()

headers = [ws.cell(1, c).value for c in range(1, last_col + 1)]

c_ger = find_col(headers, 'Gerência') or find_col(headers, 'Gerencia') or 1
c_nome = find_col(headers, 'Colaborador') or 2
c_func = find_col(headers, 'Função') or find_col(headers, 'Funcao') or 3
c_plan = find_col(headers, 'Planejado (h)') or 4
c_aloc = find_col(headers, 'Alocado (h)') or 5
c_pct = find_col(headers, '% Alocado') or 6
c_sit = find_col(headers, 'Situação') or find_col(headers, 'Situacao') or 7
c_nota = find_col(headers, 'Nota') or last_col

week_cols = [c for c in range(c_sit + 1, c_nota) if norm(ws.cell(1, c).value).startswith('s')]
num_cols = [c_plan, c_aloc, *week_cols]

# ---------- Aba de dados ----------
ws.sheet_view.showGridLines = False
ws.sheet_properties.tabColor = BLUE

for c in range(1, last_col + 1):
    L = get_column_letter(c)
    if c == c_ger:
        ws.column_dimensions[L].width = 17
    elif c == c_nome:
        ws.column_dimensions[L].width = 42
    elif c == c_func:
        ws.column_dimensions[L].width = 34
    elif c == c_sit:
        ws.column_dimensions[L].width = 24
    elif c == c_nota:
        ws.column_dimensions[L].width = 64
    elif c == c_pct:
        ws.column_dimensions[L].width = 12
    else:
        ws.column_dimensions[L].width = 13

hdr_fill = PatternFill('solid', fgColor=NAVY)
for c in ws[1]:
    c.font = Font(name=F, size=10, bold=True, color='FFFFFF')
    c.fill = hdr_fill
    eh_centro = c.column in [*num_cols, c_pct, c_sit]
    c.alignment = Alignment(horizontal='center' if eh_centro else 'left', vertical='center', wrap_text=True)
    c.border = Border(bottom=Side(style='medium', color=BLUE))
ws.row_dimensions[1].height = 34

numfmt = '#,##0.0;-#,##0.0;"–"'
for r in range(2, last + 1):
    fill = PatternFill('solid', fgColor=ZEBRA) if r % 2 == 1 else None
    note = ws.cell(r, c_nota).value or ''
    lines = max(1, math.ceil(len(str(note)) / 68))
    ws.row_dimensions[r].height = max(20, 12.5 * lines + 7)

    for col in range(1, last_col + 1):
        cell = ws.cell(r, col)
        cell.font = Font(name=F, size=9.5, color='262626')
        cell.border = box
        if fill:
            cell.fill = fill

        if col in (c_ger, c_nome, c_func):
            cell.alignment = Alignment(horizontal='left', vertical='center', indent=1 if col == c_nome else 0)
        elif col in num_cols:
            cell.number_format = numfmt
            cell.alignment = Alignment(horizontal='right', vertical='center', indent=1)
        elif col == c_pct:
            cell.number_format = '0.0%'
            cell.alignment = Alignment(horizontal='right', vertical='center', indent=1)
        elif col == c_sit:
            cell.alignment = Alignment(horizontal='center', vertical='center')
        elif col == c_nota:
            cell.font = Font(name=F, size=9, color=GRAY)
            cell.alignment = Alignment(horizontal='left', vertical='center', wrap_text=True)
        else:
            cell.alignment = Alignment(horizontal='left', vertical='center')

    ws.cell(r, c_nome).font = Font(name=F, size=9.5, bold=True, color='262626')

rng = f'{get_column_letter(c_sit)}2:{get_column_letter(c_sit)}{last}'
styles = {
    'Sem alocação': ('FBE0DE', '9C2B22'),
    'Abaixo do planejado': ('FFF0C9', '8A5A00'),
    'Estável': ('E5F6EE', '0F5132'),
    'Dentro do planejado': ('E5F6EE', '0F5132'),
    'Acima do planejado': ('DCE8F8', '1F4E8C'),
    'Sem planejamento': ('E8E4F3', '4B3A8C'),
    'Afastado': ('E0F2F1', '0F766E'),
    'Desligado': ('E4E7EB', '4B5563'),
}
for txt, (bg, fg) in styles.items():
    ws.conditional_formatting.add(
        rng,
        CellIsRule(
            operator='equal',
            formula=[f'"{txt}"'],
            fill=PatternFill('solid', bgColor=bg, fgColor=bg),
            font=Font(name=F, bold=True, color=fg),
        ),
    )

# Linha de total (respeita filtros)
t = last + 1
ws.cell(t, 1, 'TOTAL (linhas visíveis)')
for col in num_cols:
    L = get_column_letter(col)
    ws.cell(t, col, f'=SUBTOTAL(109,{L}2:{L}{last})')

for col in range(1, last_col + 1):
    c = ws.cell(t, col)
    c.fill = PatternFill('solid', fgColor=CARD)
    c.font = Font(name=F, size=10, bold=True, color=NAVY)
    c.border = Border(top=Side(style='medium', color=NAVY), bottom=thin)
    c.alignment = Alignment(
        horizontal='right' if col in num_cols else 'left',
        vertical='center',
        indent=1 if col != 1 else 0,
    )
    if col in num_cols:
        c.number_format = '#,##0.0'
ws.row_dimensions[t].height = 24

last_col_letter = get_column_letter(last_col)
ws.freeze_panes = 'C2'
ws.auto_filter.ref = f'A1:{last_col_letter}{last}'
ws.page_setup.orientation = 'landscape'
ws.page_setup.paperSize = ws.PAPERSIZE_A4
ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
ws.page_setup.fitToWidth = 1
ws.page_setup.fitToHeight = 0
ws.print_title_rows = '1:1'
ws.print_area = f'A1:{last_col_letter}{t}'
ws.page_margins.left = ws.page_margins.right = 0.4
ws.oddFooter.center.text = 'Página &P de &N'
ws.oddFooter.center.size = 8

# ---------- Aba Projetos detalhada ----------
wp = wb["Projetos"] if "Projetos" in wb.sheetnames else None
if wp:
    wp.sheet_view.showGridLines = False
    wp.sheet_properties.tabColor = BLUE
    wp.freeze_panes = "A2"
    wp.auto_filter.ref = f"A1:{get_column_letter(wp.max_column)}{wp.max_row}"
    wp.column_dimensions["A"].width = 34
    wp.column_dimensions["B"].width = 24
    wp.column_dimensions["C"].width = 24
    wp.column_dimensions["D"].width = 18
    wp.column_dimensions["E"].width = 90
    for c in wp[1]:
        c.font = Font(name=F, size=10, bold=True, color="FFFFFF")
        c.fill = hdr_fill
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        c.border = Border(bottom=Side(style="medium", color=BLUE))
    wp.row_dimensions[1].height = 34
    for r in range(2, wp.max_row + 1):
        fill = PatternFill("solid", fgColor=ZEBRA) if r % 2 == 1 else None
        for c in range(1, wp.max_column + 1):
            cell = wp.cell(r, c)
            cell.font = Font(name=F, size=9.5, color="262626")
            cell.border = box
            if fill:
                cell.fill = fill
            cell.alignment = Alignment(horizontal="right" if c in (2, 3, 4) else "left", vertical="center", wrap_text=(c == 5))
        for c in (2, 3, 4):
            wp.cell(r, c).number_format = '#,##0.0;-#,##0.0;"–"'
        wp.row_dimensions[r].height = 28

# Remove toda aba legada de resumo, em qualquer variação de nome/capitalização.
for sheet_name in list(wb.sheetnames):
    if 'resumo' in norm(sheet_name):
        wb.remove(wb[sheet_name])

wb.active = 0
for s in wb:
    s.sheet_view.tabSelected = s is wb.worksheets[0]

wb.save(OUT)
print('Arquivo gerado:', OUT)
