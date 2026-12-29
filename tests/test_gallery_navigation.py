import json
import tempfile
import unittest
from pathlib import Path
from modules import builder


class GalleryNavigationTests(unittest.TestCase):
    def test_title_keeps_the_elements_used_by_gallery_startup(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            template = root / 'template'
            template.mkdir()
            (template / 'index.html').write_text(
                '<html><head><title>Gallery</title></head><body><h1 id="title">\n'
                '<span class="gallery-emoji" aria-hidden="true">🪐</span>\n'
                '<span class="gallery-name">Gallery</span></h1></body></html>', encoding='utf-8')
            builder.generate_site(['food'], {'food': ['photo.jpg']}, {'food': {'photo': {}}},
                                  str(root / 'portfolios'), str(template))
            page = (root / 'portfolios/food/index.html').read_text(encoding='utf-8')
            self.assertIn('<title>🍱 Food</title>', page)
            self.assertIn('<span class="gallery-emoji" aria-hidden="true">🍱</span>', page)
            self.assertIn('<span class="gallery-name">Food</span>', page)

    def test_generated_gallery_and_immersive_viewer_have_a_return_link(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            template = root / 'template'
            template.mkdir()
            for name in ['index.html', 'immersive.html']:
                (template / name).write_text('<html><head><title>Gallery</title></head><body><h1 id="title">Gallery</h1></body></html>')
            builder.generate_site(['astronomy'], {'astronomy': ['photo.jpg']},
                                  {'astronomy': {'photo': {}}}, str(root / 'portfolios'), str(template))
            for name in ['index.html', 'immersive.html']:
                content = (root / 'portfolios/astronomy' / name).read_text(encoding='utf-8')
                self.assertIn('href="../../index.html?return=1" target="_top"', content)
                self.assertIn('<span class="portfolio-return-label">Back To Portfolio</span>', content)
                self.assertNotIn('Back to Camera', content)
                for asset in ['css/portfolio-controls.css', 'css/gallery-return.css', 'js/gallery-return.js',
                              'js/gallery-layout.js', 'js/gallery-inspector.js']:
                    self.assertEqual(content.count('../../assets/' + asset), 1, asset)
                # The shared control styles load first; the gallery layout builds on their tokens.
                self.assertLess(content.index('css/portfolio-controls.css'), content.index('css/gallery-return.css'))
                self.assertEqual(content.count('id="portfolio-return"'), 1)
                self.assertEqual(content.count('id="portfolio-inspector"'), 1)
                self.assertIn('>AI Inspector</button>', content)
                self.assertEqual(builder.add_gallery_return_navigation(content), content)

    def test_selects_keep_the_configured_order_and_the_full_archive(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            template = root / 'template'
            (template / 'js').mkdir(parents=True)
            (template / 'js/app.js').write_text(
                "this.images = data.image_order || Object.keys(data).filter(k => k !== 'image_order');",
                encoding='utf-8',
            )
            builder.generate_site(
                ['astronomy'], {'astronomy': ['first.jpg', 'second.jpg', 'third.jpg']},
                {'astronomy': {}}, str(root / 'portfolios'), str(template),
                selects={'astronomy': ['third', 'missing', 'first', 'third']},
            )
            gallery = root / 'portfolios/astronomy'
            metadata = json.loads((gallery / 'metadata/metadata.json').read_text(encoding='utf-8'))
            self.assertEqual(metadata['image_order'], ['first', 'second', 'third'])
            self.assertEqual(metadata['selects_order'], ['third', 'first'])
            app = (gallery / 'js/app.js').read_text(encoding='utf-8')
            self.assertIn("get('view') === 'selects'", app)
            self.assertIn('this.images = data.selects_order', app)

    def test_selects_work_with_the_toolbar_template_loader(self):
        source = 'this.images = this.metadata.image_order || Object.keys(this.metadata);'
        updated = builder.customize_gallery_app(source, 'Astronomy', has_selects=True)
        self.assertIn(source, updated)
        self.assertIn("get('view') === 'selects'", updated)
        self.assertIn('this.images = this.metadata.selects_order;', updated)


if __name__ == '__main__':
    unittest.main()
