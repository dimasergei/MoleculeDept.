#!/usr/bin/env python3
"""Create U.S. laboratory-catalog drafts; nothing here publishes to the site."""
import argparse
import csv
import datetime as dt
import json
import re
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

COLUMNS = ("compound", "vial_sizes", "price_usd", "price_per_mg_usd", "product_url", "calculator_url", "coa_url", "category", "research_area")
FLAG = re.compile(r"\b(?:dos[ei](?:s|ng)?|inject\w*|syring\w*|therap\w*|treat\w*|prescri\w*|weight loss|human use|reconstitut\w*)\b",re.I)
ENDPOINT = "http://localhost:11434/api/generate"
SYSTEM = """This is a draft for laboratory research only, not for human or animal use.
No dosing or reconstitution instructions, health or medical claims, studies, or new facts.
Only choose a framing number (0 or 1) for the supplied draft type. Do not generate factual text,
numbers other than the framing choice, prices, citations or links. Return JSON: {"choice":0}."""
FRAMES = {
    "measurements": ("Reading label quantities", "Mass and concentration are not interchangeable."),
    "unit-price": ("Comparing like-for-like package quantities", "Check the amount and pack count before comparing USD prices."),
}

def valid_url(raw):
    url = urlsplit(raw)
    if url.scheme != "https" or url.netloc != "getpurelabs.com" or not re.fullmatch(r"/[A-Za-z0-9/_-]*",url.path):
        raise ValueError("expected an HTTPS PURE public URL")
    if re.match(r"^/(api|account|my-account|cart|checkout|admin|studio)",url.path,re.I) or re.search(r"[\s<>\[\]()]",raw):
        raise ValueError("private or malformed link")
    return raw

def field(raw):
    raw = raw.strip()
    if not raw or re.search(r"[\r\n<>{}\[\]()|\x60]",raw):
        raise ValueError("invalid catalog field")
    return raw

def options(row):
    sizes, prices, rates = [row[k].split(";") for k in ("vial_sizes","price_usd","price_per_mg_usd")]
    if len(sizes) != len(prices) or len(sizes) != len(rates):
        raise ValueError("size, USD and unit-price lists must have the same length")
    for size,price,rate in zip(sizes,prices,rates):
        for value in (price,rate):
            if not re.fullmatch(r"\d+\.\d{2}",value.strip()) or Decimal(value) <= 0:
                raise ValueError("price fields must contain positive decimal USD amounts")
        yield field(size),price.strip(),rate.strip()

def select(model, kind, row):
    payload = {"model":model,"system":SYSTEM,"prompt":json.dumps({"draft_type":kind,"catalog_context":row}),"stream":False,"format":"json","options":{"temperature":0}}
    with urlopen(Request(ENDPOINT,data=json.dumps(payload).encode(),headers={"Content-Type":"application/json"}),timeout=90) as response:
        output = json.loads(json.load(response)["response"])
    if set(output) != {"choice"} or type(output["choice"]) is not int or output["choice"] not in (0,1):
        raise ValueError("Ollama did not return the allowed framing choice")
    return output["choice"]

def draft(row,kind,model,root):
    name=field(row["compound"])
    slug=re.sub(r"[^a-z0-9]+","-",name.lower()).strip("-")
    if not slug or FLAG.search(name):
        raise ValueError("compound label requires manual review")
    entries=list(options(row))
    links=list(dict.fromkeys(valid_url(row[key]) for key in ("product_url","calculator_url","coa_url") if row[key]))
    if len(links)<2:
        raise ValueError("at least two distinct verified catalog/tool/report links are required")
    heading=FRAMES[kind][select(model,kind,row)]
    title=name+(" laboratory measurement reference" if kind=="measurements" else " USD unit-price comparison")
    desc=("Compare catalog label quantities and laboratory units for " if kind=="measurements" else "Compare catalog package prices in USD for ")+name+"."
    filename=slug+"-"+kind+".md"
    canonical="https://getpurelabs.com/research-documentation/"+filename[:-3]
    body=["---",f"title: {json.dumps(title)}",f"description: {json.dumps(desc)}",f"canonical: {json.dumps(canonical)}",f"date: {dt.date.today()}","---","",f"# {title}","","For laboratory research only. Not for human or animal use.","",f"## {heading}",""]
    if kind=="measurements": body+=["Label mass describes an amount. Concentration relates an amount to volume, and molar concentration also requires a verified molar mass. The linked laboratory calculator explains the distinction with a sodium chloride example.","","| Catalog label quantity |","| --- |"]+[f"| {size} |" for size,_,_ in entries]
    else: body+=["Unit prices below are the recorded catalog values, not a checkout quote. Compare the same format, size and pack basis.","","| Catalog label quantity | Listed price (USD) | Listed price per mg (USD) |","| --- | ---: | ---: |"]+[f"| {size} | {price} | {rate} |" for size,price,rate in entries]
    body+=["","## Sources",""]+[f"- [SOURCE {i}]({href})" for i,href in enumerate(links,1)]
    content="\n".join(body)+"\n"
    target=root/filename
    if target.exists(): raise ValueError("draft already exists; choose another output folder")
    target.write_text(content,encoding="utf-8")
    flags=sorted(set(x.lower() for x in FLAG.findall(content.replace("Not for human or animal use.",""))))
    return filename,len(content.split())," | ".join(links),";".join(flags)

def main():
    arg=argparse.ArgumentParser(description=__doc__)
    arg.add_argument("catalog",type=Path)
    arg.add_argument("--model",required=True)
    arg.add_argument("--limit",type=int,default=20,help="max draft files")
    opt=arg.parse_args()
    if opt.limit<1: arg.error("--limit must be positive")
    root=Path("content/pending-review").resolve()
    if root != (Path.cwd().resolve()/"content"/"pending-review"):
        arg.error("draft directory cannot be a symlink")
    root.mkdir(parents=True,exist_ok=True)
    produced=0
    with opt.catalog.open(newline="",encoding="utf-8-sig") as cat,(root/"review-checklist.csv").open("x",newline="",encoding="utf-8") as report:
        rows=csv.DictReader(cat)
        if not set(COLUMNS).issubset(rows.fieldnames or []):
            raise ValueError("missing required CSV headers")
        w=csv.writer(report)
        w.writerow(("draft","words","links","flags_or_error"))
        for line,row in enumerate(rows,2):
            for kind in FRAMES:
                if produced>=opt.limit: return
                try:
                    result=draft(row,kind,opt.model,root)
                    w.writerow(result)
                    produced+=1
                    report.flush()
                except (ValueError,OSError,InvalidOperation) as ex:
                    w.writerow((f"row {line} {kind}",0,"",str(ex)))
    if not produced: raise SystemExit("No drafts produced; check the review checklist.")

if __name__=="__main__": main()
