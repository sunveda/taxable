export const krakenCsvHeader = 'txid,refid,time,type,subtype,aclass,asset,amount,fee,balance';
export const krakenCsvRow = (fields: string[]) =>
  fields.map((value) => '"' + value.replaceAll('"', '""') + '"').join(',');
