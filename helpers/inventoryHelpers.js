export const getStockThreshold = (item) => {
  const configuredThreshold = Number(item?.reorder_point);

  if (
    item?.reorder_point !== null &&
    item?.reorder_point !== undefined &&
    item?.reorder_point !== "" &&
    Number.isFinite(configuredThreshold) &&
    configuredThreshold > 0
  ) {
    return configuredThreshold;
  }

  return 2;
};

export const isLowStock = (item) =>
  Number.isFinite(Number(item?.stock)) &&
  Number(item.stock) <= getStockThreshold(item);
