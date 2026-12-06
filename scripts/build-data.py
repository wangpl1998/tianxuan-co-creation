from __future__ import annotations

import json
import re
import zipfile
import xml.etree.ElementTree as ET
from collections import OrderedDict
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
WORKBOOK = ROOT / "商品.xlsx"
QR_DIR = ROOT / "mini_qrcode_export"
OUTPUT = ROOT / "public" / "data" / "products.json"
SHEET_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
# 店铺主营食品与酒饮，礼盒只上架这一类商品。
KEEP_CATEGORY1 = "食品酒饮"


def clean(value):
    if value is None:
        return ""
    return str(value).strip()


def clean_id(value):
    """商品编号在小程序导出表里是浮点字符串（如 5248987.0），这里还原为整数编号。"""
    text = clean(value)
    if text.endswith(".0"):
        text = text[:-2]
    return text


def number(value):
    text = clean(value)
    if text == "":
        return None
    try:
        return float(text)
    except ValueError:
        return None


def display_number(value):
    if value is None:
        return None
    return int(value) if float(value).is_integer() else value


def column_index(column):
    index = 0
    for char in column:
        index = index * 26 + (ord(char) - ord("A") + 1)
    return index


def read_workbook_rows(workbook):
    """直接解析 xlsx 内部 XML。

    小程序后台导出的表格使用内联字符串，且 dimension 常被写成 A1，
    用 openpyxl 的常规读取会漏掉数据行，所以这里自行解析工作表。
    """
    with zipfile.ZipFile(workbook) as archive:
        shared_strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            for item in root.iter(SHEET_NS + "si"):
                shared_strings.append("".join(node.text or "" for node in item.iter(SHEET_NS + "t")))
        sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))

    rows = []
    for row in sheet.iter(SHEET_NS + "row"):
        values = {}
        for cell in row.iter(SHEET_NS + "c"):
            column = "".join(char for char in cell.get("r", "") if char.isalpha())
            cell_type = cell.get("t")
            if cell_type == "inlineStr":
                node = cell.find(SHEET_NS + "is/" + SHEET_NS + "t")
                value = node.text if node is not None else ""
            elif cell_type == "s":
                node = cell.find(SHEET_NS + "v")
                index = int(node.text) if node is not None and node.text else -1
                value = shared_strings[index] if 0 <= index < len(shared_strings) else ""
            else:
                node = cell.find(SHEET_NS + "v")
                value = node.text if node is not None else ""
            values[column_index(column)] = value
        rows.append(values)
    return rows


def load_qr_files():
    qr_by_product = {}
    for file in QR_DIR.iterdir():
        if not file.is_file():
            continue
        match = re.search(r"_(\d+)_", file.name)
        if not match:
            continue
        product_id = match.group(1)
        qr_by_product[product_id] = {
            "fileName": file.name,
            "path": "/mini_qrcode_export/" + quote(file.name),
        }
    return qr_by_product


def main():
    rows = read_workbook_rows(WORKBOOK)
    if not rows:
        raise SystemExit(f"商品表格为空：{WORKBOOK}")

    header = {index: clean(value) for index, value in rows[0].items()}
    qr_by_product = load_qr_files()
    products = OrderedDict()

    for values in rows[1:]:
        if not any(clean(value) for value in values.values()):
            continue
        row = {header[index]: value for index, value in values.items() if header.get(index)}
        if clean(row.get("一级分类")) != KEEP_CATEGORY1:
            continue
        product_id = clean_id(row.get("商品Id"))
        if not product_id:
            continue

        price = number(row.get("销售价"))
        spec_value = clean(row.get("商品规格值"))
        sku_id = clean_id(row.get("商品SKUId"))
        sku_code = clean(row.get("SKU编码"))

        if product_id not in products:
            qr = qr_by_product.get(product_id)
            products[product_id] = {
                "productId": product_id,
                "name": clean(row.get("商品名称")),
                "merchant": clean(row.get("商家")),
                "brand": clean(row.get("品牌名称")) or "其他",
                "category1": clean(row.get("一级分类")),
                "category2": clean(row.get("二级分类")),
                "category3": clean(row.get("三级分类")),
                "priceMin": price,
                "priceMax": price,
                "specs": [],
                "qrCodePath": qr["path"] if qr else "",
                "qrFileName": qr["fileName"] if qr else "",
                "hasQrCode": bool(qr),
            }

        product = products[product_id]
        if price is not None:
            product["priceMin"] = price if product["priceMin"] is None else min(product["priceMin"], price)
            product["priceMax"] = price if product["priceMax"] is None else max(product["priceMax"], price)
        product["specs"].append(
            {
                "skuId": sku_id,
                "skuCode": sku_code,
                "value": spec_value,
                "price": price,
            }
        )

    output = []
    for product in products.values():
        searchable_parts = [
            product["name"],
            product["merchant"],
            product["brand"],
            product["category1"],
            product["category2"],
            product["category3"],
            " ".join(spec["value"] for spec in product["specs"]),
        ]
        product["priceMin"] = display_number(product["priceMin"])
        product["priceMax"] = display_number(product["priceMax"])
        for spec in product["specs"]:
            spec["price"] = display_number(spec["price"])
        product["searchText"] = " ".join(part for part in searchable_parts if part)
        output.append(product)

    output.sort(key=lambda item: (not item["hasQrCode"], item["category2"], item["brand"], item["name"]))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {len(output)} products to {OUTPUT}")
    print(f"Products with QR code: {sum(1 for item in output if item['hasQrCode'])}")


if __name__ == "__main__":
    main()
