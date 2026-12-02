---
layout: page
title: About
permalink: /about.html
---


<div class="box box--intro">
  <img src="/assets/images/mid2.png" alt="MID2 logo">
  <div>
    <p>I am a full professor in Aerospace Engineering (AE) at <strong>ISAE-SUPAERO</strong>, attached to the Aerospace Design group at <strong>TSAAELab</strong>.</p>
    <p>I lead the <strong>MID2</strong> group — <em>Multidisciplinary optimization for aerospace Innovation: eco Design and Data</em> — which develops methods for design optimization and data-driven/AI-assisted decision-making, with applications in aerospace engineering.</p>
  </div>
</div>

<details markdown="1">

<summary>The story of my life [TO READ]</summary>

# My Starting Point (polished with ChatGPT)

Back in high school in France, a small group of us—the geeks, perhaps—owned an HP 48G calculator. Looking back, that little machine probably changed the course of my career.

It introduced me to **Reverse Polish Notation (RPN)**, then to the **RPL programming language**, and eventually to something even more fascinating: **assembly language**. It was the first time I experienced what programming really meant—understanding how a machine thinks.

- [More on the HP 48](https://en.wikipedia.org/wiki/HP_48_series)
- [More on Assembly language](https://en.wikipedia.org/wiki/Assembly_language)

University was my next turning point. During my final research project at **ENSEIRB (University of Bordeaux)**, I started programming in **C**, learning from Dennis Ritchie's legendary book while implementing algorithms such as **2D FFTs** and the **Hough Transform**.

Around the same period, during my MSc in Mechatronics, I remember implementing the **Simplex algorithm** directly on my HP 48G. Yes, on a calculator. I also built some of my first **multilayer perceptrons (MLPs)** in MATLAB as part of an *Artificial Neural Networks* course.

Looking back, I realize that machine learning had already entered the story—long before it became fashionable.

- [More on Dennis Ritchie](https://en.wikipedia.org/wiki/Dennis_Ritchie)
- [More on the Simplex algorithm](https://en.wikipedia.org/wiki/Simplex_algorithm)

Around that time, I also discovered **structural dynamics** and, with it, a whole new way of thinking about engineering problems. The **Rayleigh–Ritz method**, finite element formulations, modal analysis, and numerical approximations fascinated me because they beautifully connected mathematics, physics, and computation. My bookshelf quickly filled with classics such as *Vibrations des structures* by **Georges Venizelos**, *Analyse des structures par la méthode des éléments finis* by **Jean-François Imbert**, *The Finite Element Method* by **O. C. Zienkiewicz**, and *Méthode des éléments finis : Approche pratique en mécanique des structures* by **Michel Cazenave**. Looking back, I realize how fortunate we were as students: we had the time to read these books from cover to cover, work through the derivations, and truly understand the ideas rather than simply applying the methods. Those books didn't just teach algorithms—they shaped the way I still approach engineering today.

- [*Vibrations des structures* — Georges Venizelos](https://www.decitre.fr/livres/vibrations-des-structures-9782710805956.html)
- [*Analyse des structures par la méthode des éléments finis* — Jean-François Imbert](https://www.eyrolles.com/Sciences/Livre/analyse-des-structures-par-la-methode-des-elements-finis-9782866016923/)
- [*The Finite Element Method, Fifth Edition, Volume 1: The Basis* — O. C. Zienkiewicz & R. L. Taylor](https://shop.elsevier.com/books/the-finite-element-method-volume-1/zienkiewicz/978-0-7506-6320-7)
- [*Méthode des éléments finis : Approche pratique en mécanique des structures* — Michel Cazenave](https://www.editions-ellipses.fr/accueil/4402-methode-des-elements-finis-approche-pratique-en-mecanique-des-structures-9782729833155.html)

There was no Stack Overflow, no GitHub, and certainly no AI assistant. When you wanted to understand an algorithm, you opened a book, took a pencil, and worked through the derivation until it made sense.

Then came my PhD.

MATLAB became my everyday scientific companion for **wavelet analysis**, **modal analysis**, and **vibration processing**. After years of wrestling with multidimensional arrays in C, MATLAB felt almost magical: concise, expressive, and designed for scientific computing.

Cleve Moler's books were constant companions. Years later, I had the pleasure of meeting **Cleve Moler**, one of MATLAB's founders—a memorable moment for someone who had learned so much from his work.

At the same time, Stéphane Mallat's *Wavelet Tour* rarely left my desk, while Pete Avitabile's *Modal Space* papers became an invaluable source of practical engineering insight.

My PhD also marked my first real experience with machine learning applied to engineering. I built the database of damaged / undamaged structures with FEA, developed MATLAB implementations of MLPs for pattern recognition, and learned from Gérard Dreyfus et al (including Manuel Samuelides) excellent book *Apprentissage statistique : réseaux de neurones, cartes topologiques, machines à vecteurs supports* (Eyrolles, 2008).

- [More on Cleve Moler](https://en.wikipedia.org/wiki/Cleve_Moler)
- [More on Stéphane Mallat](https://www.college-de-france.fr/en/person/stephane-mallat)
- [More on Pete Avitabile](https://www.uml.edu/research/sdasl/education/modal-space.aspx)
- [More on Manuel Samuelides](https://www.researchgate.net/profile/Manuel-Samuelides/4)

Then, in 2006, another unexpected chapter began.

I became **Manuel Samuelides' colleague**, and a few years later we started collaborating on structural optimization (with Airbus/Onera on Mixture of Experts (already GP aka Kriging). It's funny how books that shape your education sometimes lead you to work alongside their authors. Oh Finally,  Manuel also introduced me to Nathalie Bartoli at ONERA. She will become on of my strongest partner in research (on the SMT project started with Prof. Martins).

## Why I use to Teach with MATLAB

People often ask me why I still teach with MATLAB, even though I also use and teach **Python** and **Julia**.

The answer has very little to do with syntax... let's check This Post, there is a nice comparison of Matlab (Julia) and Python.  who wins?
[Quadratic Form](https://mid2supaero.github.io/general/2026/07/19/quadratic.html)

One of MATLAB's greatest strengths, in my opinion, is the quality of its documentation. Every important numerical function is carefully documented, and the implementation is almost always linked to the original scientific literature.

Take `fft`, for example. Its documentation doesn't just explain how to call the function—it points you directly to the algorithms behind it:

1. FFTW — https://www.fftw.org
2. Frigo, M., & Johnson, S. G. *FFTW: An Adaptive Software Architecture for the FFT*. *Proceedings of the International Conference on Acoustics, Speech, and Signal Processing (ICASSP)*, 1998.

For students, this changes everything.

Software stops being a black box and becomes a gateway to the scientific literature. A single function call can lead to the original paper, then to the underlying mathematics, and eventually to a deeper understanding of the field.

I feel the same way about beautifully crafted scientific figures. A good figure can explain an idea faster than pages of equations. The [MIT LAE Seminar](https://github.com/SichengHe/MIT_LAE_seminar) is a wonderful example of this philosophy.

## And Then...

Then came **Python 2.4**, during the final year of my PhD.

Then **GitHub** changed how we collaborate.

Then **Google Colab** made reproducible computing accessible to everyone.

Then **ChatGPT**, **Claude**, **Gemini**, **AntiGravity**, and the entire new generation of AI assistants fundamentally changed how we write code, explore ideas, and learn.

And the story is still being written.

---

I think the common thread isn't MATLAB, C, Python, or AI.

It's curiosity.

From an HP 48G calculator to today's AI copilots, every new tool has been another opportunity to learn, understand a little more deeply, and pass that knowledge on to the next generation.

PS: SMT has been efficiently refactored by Claude and Remi Lafage (ONERA).

</details>


<div class="box box--wide">
  <p>Since 2017, I'm part of SMT The Surrogate Modeling Toolbox opensource project.</p>
  <div class="chips-list"><ul>
    <li><a href="https://github.com/SMTorg/SMT">SMT Github</a></li>
    <li><a href="https://smt.readthedocs.io/en/latest/">SMT Documentation</a></li>
  </ul></div>
</div>

## Affiliations

Université de Toulouse, ISAE-SUPAERO, 10 avenue Marc Pellegrin, 31400, Toulouse , France. For Education

Université de Toulouse,TSAAELab, 10 avenue Marc Pellegrin, 31400, Toulouse , France. For Research

Fédération ENAC ISAE-SUPAERO ONERA, Université de Toulouse, Toulouse, 31400, France. For Research

# Contact

📥 joseph.morlier at isae-supaero.fr
Tel: +33 (0)5 61 33 81 31



<div class="chips-list" markdown="1">

- [ISAE-SUPAERO personnel page](https://personnel.isae-supaero.fr/joseph-morlier/?lang=fr)
- [LinkedIn](https://www.linkedin.com/in/joseph-morlier-890176168/)
- [Google Maps](https://www.google.com/maps/place/ISAE-SUPAERO/@43.5664595,1.4729086,17z)

</div>

## Elsewhere

<div class="chips-list" markdown="1">

- [ISAE-SUPAERO personnel page](https://personnel.isae-supaero.fr/joseph-morlier/?lang=fr)
- [LinkedIn](https://www.linkedin.com/in/joseph-morlier-890176168/)
- [Google Scholar](https://scholar.google.fr/citations?user=wi1HSroAAAAJ&hl=fr)
- [Webofsciences](https://www.webofscience.com/wos/author/rid/Y-1209-2019)
- [Openalex](https://openalex.org/authors/A5005187572)
- [ORCID](https://orcid.org/0000-0002-1511-2086)

</div>

💻 “Hello Prof”


# Hello Prof on buy me a coffee

Contact me if you need help
[coffee](https://buymeacoffee.com/helloprof)
* **Author:** J.Morlier


💻 “Vibe Coding”
As AI assistants are transforming the way we write software, I want to explore a simple question:
Can we faithfully recreate scientific software directly from published papers?

In this series, I’ll rebuild open-source implementations of classical and modern scientific methods—from optimization and surrogate modeling to computational mechanics and machine learning—using AI-assisted development. The goal isn’t merely to generate code, but to understand the underlying algorithms, assess reproducibility, and make research software more accessible to students and researchers.

# Definition of Vibe Coding

Vibe coding is a software development approach where you build applications entirely by conversing with an AI in natural language. Instead of writing code line-by-line, you describe your vision or "vibe," and AI models handle the generation, testing, and deployment, allowing you to focus purely on the creative outcome. 

[Vibe coding](https://en.wikipedia.org/wiki/Vibe_coding)


<div class="box box--wide" markdown="1">

### HelloProf on buy me a coffee

Contact me if you need help
[coffee](https://buymeacoffee.com/helloprof)
* **Author:** J.Morlier
Here are two examples available for free

</div>


<div class="box box--wide" markdown="1">

### [REMAL](https://arxiv.org/html/2606.13245v1)
* **Authors:** Kail Yuan, Ashwin Renganathan
* **Published:** June 11, 2026  
* **Link:** [Read Article](https://arxiv.org/abs/2606.13245)

**Summary:** Multidisciplinary design analysis of coupled engineering systems requires the computation of equilibrium states in which all disciplinary coupling variables are mutually consistent. Conventional fixed-point iteration resolves this consistency problem separately at each design point, which can become expensive when disciplinary evaluations are costly and many analyses are required in outer-loop tasks such as multidisciplinary design optimization, uncertainty quantification, or digital twin updating. This paper introduces REMAL, a residual manifold surrogate modeling framework for coupled systems.

* **Link:** [Play with the testcase vibecoded, it works on colab](https://github.com/mid2SUPAERO/mid2SUPAERO.github.io/blob/main/_notebooks/REMAL_CasADi.ipynb)


</div>


<div class="box box--wide" markdown="1">

### [ClarkeLib](https://github.com/nomad-vagabond/ClarkeLib/tree/master)
* **Author:** Vadym Pasko.
* **Published:** Mai, 2026  
* **Link:** [Read Article](https://www.researchgate.net/publication/324589938_Open_library_for_space_elevator_design_and_engineering_Analyses_of_tether_tapering_functions)

**Summary:** Tapering of a space elevator’s tether from the planet surface to the altitude of the synchronous orbit
and further to the counterweight altitude can reduce the mass of the whole system, as well as provide more
or less even distribution of stress along the tether rather than in the case of using uniform tether. This
document presents the analyses of some tether tapering functions and shows that exponentially tapered
tether is not an optimal solution for the space elevator with climbers or other point loads like transitional
stations. To handle these analyses ClarkeLib – an open library for calculation of basic space elevator
parameters and loads has been developed.

* **Link:** [Play with the vibecode, it works on colab](https://github.com/mid2SUPAERO/mid2SUPAERO.github.io/blob/main/_notebooks/REMAL_CasADi.ipynb)


</div>


<div class="box box--wide" markdown="1">

### Recreation with my friend NotebookLM (Gemini)
* **Authors:** J.Morlier and students
<details markdown="1">

<summary>The 180 line [TO READ]</summary>

Look How Gemini ingests a full paper and is able to create an organized presentation.

[Structural Optimization in 180 Lines](https://github.com/mid2SUPAERO/mid2SUPAERO.github.io/blob/main/_notebooks/The_180_Line.pdf)

more mathematical details in this post [QuadraticForm](https://mid2supaero.github.io/general/2026/07/19/quadratic.html)

</details>


</div>
