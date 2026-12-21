from pathlib import Path

from PIL import Image

from tools.catalogue import images
from tools.catalogue.model import ProductSpec


def spec(title, product_type="ColorFill", handle="colorfill-black") -> ProductSpec:
    return ProductSpec(
        handle=handle, title=title, product_type=product_type, option_names=("Format", "Pack"),
        variants=[], status="DRAFT", markets=frozenset(), metafields={}, template_suffix=None,
        tags=(), redirect_from=(), category_gid="", seo_title="", seo_description="",
    )


def test_swatch_is_solid_hex(tmp_path):
    out = tmp_path / "swatch.png"
    out.write_bytes(images.swatch_png("#1a1a1a"))
    im = Image.open(out)
    assert im.size == (2048, 2048)
    assert im.format == "PNG"
    assert im.convert("RGB").getpixel((1024, 1024)) == (0x1A, 0x1A, 0x1A)


def test_swatch_label_leaves_the_centre_solid(tmp_path):
    out = tmp_path / "swatch.png"
    out.write_bytes(images.swatch_png("#D3CEBF", size=512, name="Sarsen Grey", code="CF119"))
    im = Image.open(out).convert("RGB")
    assert im.getpixel((256, 256)) == (0xD3, 0xCE, 0xBF)
    # the label is drawn: the bottom-left block is not one flat colour
    assert len({im.getpixel((x, y)) for x in range(20, 200) for y in range(400, 500)}) > 1


def test_prepare_squares_and_caps_size(tmp_path):
    src = tmp_path / "wide.png"
    Image.new("RGB", (3000, 1000), (200, 0, 0)).save(src)
    dst = images.prepare(src, tmp_path / "out" / "wide.jpg")
    im = Image.open(dst)
    assert dst == tmp_path / "out" / "wide.jpg"
    assert im.format == "JPEG"
    assert im.size == (2048, 2048)
    assert im.getpixel((1024, 5)) == (255, 255, 255)      # white padding above
    assert im.getpixel((1024, 1024))[0] > 190             # the picture in the middle
    assert not im.getexif()


def test_prepare_does_not_upscale_small_images(tmp_path):
    src = tmp_path / "small.png"
    Image.new("RGBA", (600, 400), (0, 0, 0, 0)).save(src)  # transparent -> white
    im = Image.open(images.prepare(src, tmp_path / "small.jpg"))
    assert im.size == (600, 600)
    assert im.getpixel((300, 300)) == (255, 255, 255)


def test_has_image_false_without_mapping(tmp_path):
    csv = tmp_path / "image_map.csv"
    csv.write_text("handle,drive_file_id,position,alt\nflooring-felt-pad-multi-pack,abc,1,Felt pads\n")
    assert images.has_image("flooring-felt-pad-multi-pack", map_path=csv, swatch_dir=tmp_path)
    assert not images.has_image("flooring-lvt-floor-fitters-kit", map_path=csv, swatch_dir=tmp_path)
    assert not images.has_image("anything", map_path=tmp_path / "missing.csv", swatch_dir=tmp_path)


def test_live_products_keep_their_shopify_media(tmp_path):
    assert images.has_image("drainer-jig", map_path=tmp_path / "none.csv", swatch_dir=tmp_path)


def test_generated_row_counts_only_when_the_swatch_exists(tmp_path):
    csv = tmp_path / "image_map.csv"
    csv.write_text("handle,drive_file_id,position,alt\ncolorfill-sienna,generated,2,Swatch\n")
    assert not images.has_image("colorfill-sienna", map_path=csv, swatch_dir=tmp_path)
    (tmp_path / "colorfill-sienna.png").write_bytes(b"x")
    assert images.has_image("colorfill-sienna", map_path=csv, swatch_dir=tmp_path)


def test_alt_text_names_colour_and_format():
    s = spec("ColorFill – Barley Grain")
    assert images.alt_text(s, 1) == "ColorFill Barley Grain, 25g tube with applicator"
    assert images.alt_text(s, 2) == "ColorFill Barley Grain colour swatch"
    assert images.alt_text(s, 3) == "ColorFill Barley Grain boxed kit colour swatch"


def test_alt_text_for_other_products_uses_the_title():
    s = spec("Drainer Jig", product_type="Jigs", handle="drainer-jig")
    assert images.alt_text(s, 1) == "Drainer Jig"
    assert images.alt_text(s, 2) == "Drainer Jig – image 2"


def test_swatches_with_wrong_text_are_regenerated():
    colours = ["Polar White", "Oak Woodmix", "Walnut", "Linear Oak Effect", "Black"]
    files = []
    for i, c in enumerate(colours):
        files += [{"id": f"p{i}", "title": f"ColorFill Tube - {c} (9-Pack) - 1.jpg", "mimeType": "image/jpeg"},
                  {"id": f"s{i}", "title": f"ColorFill Tube - {c} (9-Pack) - 2.jpg", "mimeType": "image/jpeg"}]
    cat = [spec(f"ColorFill – {c}", handle="colorfill-" + c.lower().replace(" ", "-")) for c in colours]
    second = {r["handle"]: r["drive_file_id"] for r in images.propose_rows(cat, {"files": files})
              if r["position"] == "2"}
    assert [second[h] for h in list(second)[:4]] == ["generated"] * 4
    assert second["colorfill-black"] == "s4"


def test_box_images_with_wrong_names_are_dropped():
    colours = ["Walnut", "Linear Oak Effect", "Black"]
    files = []
    for i, c in enumerate(colours):
        files += [{"id": f"p{i}", "title": f"ColorFill Tube - {c} (9-Pack) - 1.jpg", "mimeType": "image/jpeg"},
                  {"id": f"b{i}", "title": f"ColorFill Box - {c}.jpg", "mimeType": "image/jpeg"}]
    cat = [spec(f"ColorFill – {c}", handle="colorfill-" + c.lower().replace(" ", "-")) for c in colours]
    third = {r["handle"] for r in images.propose_rows(cat, {"files": files}) if r["position"] == "3"}
    assert third == {"colorfill-black"}
