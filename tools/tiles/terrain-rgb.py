"""Encode a float DEM (EPSG:3857) as Mapbox Terrain-RGB: v = (h + 10000) * 10.

Usage: python3 -I terrain-rgb.py <dem.tif> <out.tif>
MapLibre decodes h = -10000 + (R*65536 + G*256 + B) * 0.1. Nodata becomes 0 m.
"""
import sys
import numpy as np
from osgeo import gdal

gdal.UseExceptions()

src_path, out_path = sys.argv[1], sys.argv[2]
src = gdal.Open(src_path)
band = src.GetRasterBand(1)
h = band.ReadAsArray().astype(np.float64)
nodata = band.GetNoDataValue()
if nodata is not None:
    h[h == nodata] = 0
h[~np.isfinite(h)] = 0
v = np.round((h + 10000) * 10).astype(np.uint32)
out = gdal.GetDriverByName('GTiff').Create(
    out_path, src.RasterXSize, src.RasterYSize, 3, gdal.GDT_Byte, ['COMPRESS=DEFLATE'])
out.SetGeoTransform(src.GetGeoTransform())
out.SetProjection(src.GetProjection())
out.GetRasterBand(1).WriteArray(((v >> 16) & 255).astype(np.uint8))
out.GetRasterBand(2).WriteArray(((v >> 8) & 255).astype(np.uint8))
out.GetRasterBand(3).WriteArray((v & 255).astype(np.uint8))
out.FlushCache()
print(f'encoded {src.RasterXSize}x{src.RasterYSize}, height range {h.min():.0f}..{h.max():.0f} m')
