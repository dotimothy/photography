// Shared by the polished parts of the camera. The LCD keeps its own unlit material.
function createCameraReflections(body, lcd) {
    const environment = new THREE.CubeTexture(Array.from({ length: 6 }, (_, face) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 64;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#0a0d12';
        ctx.fillRect(0, 0, 64, 64);
        if (face !== 3) {
            const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 26);
            glow.addColorStop(0, face === 2 ? '#ccd3d8' : '#687585');
            glow.addColorStop(0.55, face === 2 ? '#97a0a8' : '#364352');
            glow.addColorStop(1, '#0a0d12');
            ctx.save();
            ctx.translate(face % 2 ? 12 : -10, -5);
            ctx.scale(1, 0.6);
            ctx.fillStyle = glow;
            ctx.fillRect(4, 4, 56, 56);
            ctx.restore();
        }
        return canvas;
    }));
    environment.encoding = THREE.sRGBEncoding;
    environment.generateMipmaps = true;
    environment.minFilter = THREE.LinearMipmapLinearFilter;
    environment.needsUpdate = true;

    const parts = [];
    body.traverse(mesh => {
        if (!mesh.material?.userData.cameraReflector) return;
        const material = mesh.material;
        material.envMap = environment;
        parts.push({ mesh, material });
    });

    const viewToBody = new THREE.Matrix4();
    const uniforms = {
        viewToBody: { value: viewToBody },
        lcdImage: { value: lcd.material.map },
        lcdCenter: { value: lcd.position },
        lcdSize: { value: new THREE.Vector2(lcd.geometry.parameters.width, lcd.geometry.parameters.height) },
        reflectionStrength: { value: 0 }
    };
    const variants = new Map();
    function refined(material) {
        if (variants.has(material)) return variants.get(material);
        const result = material.clone();
        result.emissive = material.emissive; // Keep control hover and click highlights across switches.
        result.customProgramCacheKey = () => 'camera-close-up-reflections-v1';
        result.onBeforeCompile = shader => {
            Object.assign(shader.uniforms, uniforms);
            shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
                #include <common>
                uniform mat4 viewToBody;
                uniform sampler2D lcdImage;
                uniform vec3 lcdCenter;
                uniform vec2 lcdSize;
                uniform float reflectionStrength;

                // One reflected ray, intersected with the LCD and rectangular studio emitters.
                // Work in camera-body coordinates so the rig follows an orbit or a resize.
                vec3 traceCameraReflection(vec3 origin, vec3 ray, float rough) {
                    if (abs(ray.z) < 0.001) return vec3(0.0);
                    if (origin.z < lcdCenter.z && ray.z > 0.0) {
                        float t = (lcdCenter.z - origin.z) / ray.z;
                        vec2 offset = origin.xy + t * ray.xy - lcdCenter.xy;
                        vec2 uv = offset * vec2(-1.0, 1.0) / lcdSize + 0.5;
                        if (all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) {
                            return sRGBToLinear(texture2D(lcdImage, uv, rough * 3.0)).rgb;
                        }
                    }
                    float t = (sign(ray.z) * 18.0 - origin.z) / ray.z;
                    if (t <= 0.0) return vec3(0.0);
                    vec2 hit = origin.xy + t * ray.xy;
                    float blur = 0.15 + t * rough * rough;
                    vec2 key = abs(hit - vec2(-5.0, 4.0)) - vec2(3.0, 5.0);
                    vec2 rim = abs(hit - vec2(9.0, 1.0)) - vec2(0.85, 7.0);
                    return vec3(1.9, 1.8, 1.65) * (1.0 - smoothstep(-blur, blur, max(key.x, key.y)))
                         + vec3(1.0, 1.4, 1.8) * (1.0 - smoothstep(-blur, blur, max(rim.x, rim.y)));
                }`).replace('#include <lights_fragment_end>', `
                #include <lights_fragment_end>
                vec3 eye = normalize(vViewPosition);
                vec3 ray = normalize(mat3(viewToBody) * reflect(-eye, normal));
                vec3 origin = (viewToBody * vec4(-vViewPosition, 1.0)).xyz;
                vec3 fresnel = mix(material.specularColor, vec3(1.0), pow(1.0 - saturate(dot(eye, normal)), 5.0));
                reflectedLight.indirectSpecular += reflectionStrength * fresnel
                    * traceCameraReflection(origin, ray, material.specularRoughness);`);
        };
        variants.set(material, result);
        return result;
    }

    let active = false, stillSince = null;
    const lastPosition = new THREE.Vector3(), lastRotation = new THREE.Quaternion();
    return function update(camera, eligible, now) {
        if (!eligible && stillSince === null) return;
        if (!eligible) stillSince = null;
        else if (stillSince === null || lastPosition.distanceToSquared(camera.position) > 0.000004 ||
            1 - Math.abs(lastRotation.dot(camera.quaternion)) > 0.0000001) {
            lastPosition.copy(camera.position);
            lastRotation.copy(camera.quaternion);
            stillSince = now;
        }
        const settled = eligible && now - stillSince >= 250;
        if (active !== settled) {
            active = settled;
            for (const { mesh, material } of parts) mesh.material = active ? refined(material) : material;
        }
        if (active) {
            body.updateWorldMatrix(true, false);
            camera.updateWorldMatrix(true, false);
            viewToBody.copy(body.matrixWorld).invert().multiply(camera.matrixWorld);
            uniforms.reflectionStrength.value = Math.min(1, (now - stillSince - 250) / 220);
        }
    };
}
